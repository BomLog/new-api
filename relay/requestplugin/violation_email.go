package requestplugin

import (
	"context"
	"encoding/json"
	"fmt"
	"html"
	"maps"
	"net/mail"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

const (
	defaultViolationCooldownMinutes = 15
	maxViolationCooldownMinutes     = 1440
	violationEmailQueueSize         = 128
	violationEmailWorkers           = 2
	violationCooldownPruneThreshold = 4096
	violationCooldownRetention      = 24 * time.Hour
	violationDropWarnInterval       = time.Minute
	maxViolationAdminCC             = 10
	maxRejectedPromptBytes          = 64 * 1024
)

type violationEmailConfig struct {
	Enabled         bool   `json:"emailNotifyEnabled"`
	NotifyOnAudit   bool   `json:"emailNotifyOnAudit"`
	IncludePrompt   *bool  `json:"emailIncludePrompt"`
	CooldownMinutes *int   `json:"emailCooldownMinutes"`
	Subject         string `json:"emailSubject"`
	ExtraNote       string `json:"emailExtraNote"`
	AdminCC         string `json:"emailAdminCC"`
}

func (c violationEmailConfig) includePrompt() bool {
	if c.IncludePrompt == nil {
		return true
	}
	return *c.IncludePrompt
}

func (c violationEmailConfig) cooldown() time.Duration {
	minutes := defaultViolationCooldownMinutes
	if c.CooldownMinutes != nil {
		minutes = max(0, min(*c.CooldownMinutes, maxViolationCooldownMinutes))
	}
	return time.Duration(minutes) * time.Minute
}

type violationEmailEvent struct {
	InstanceID   string
	InstanceName string
	PluginKey    string
	UserID       int
	Username     string
	TokenName    string
	RequestID    string
	Model        string
	Path         string
	Stage        string
	Action       string // "reject", "stop", or "audit"
	Code         string
	RuleID       string
	Categories   []string
	Notice       map[string]string
	Prompt       string
	OccurredAt   time.Time
	FallbackLang string
	Config       violationEmailConfig
}

type violationCooldownKey struct {
	instanceID string
	userID     int
}

type violationCooldownEntry struct {
	lastSent   time.Time
	suppressed int
}

type violationEmailDispatcher struct {
	startOnce    sync.Once
	jobs         chan violationEmailEvent
	mu           sync.Mutex
	cooldowns    map[violationCooldownKey]*violationCooldownEntry
	lastDropWarn time.Time
}

var (
	violationEmails = &violationEmailDispatcher{
		jobs:      make(chan violationEmailEvent, violationEmailQueueSize),
		cooldowns: map[violationCooldownKey]*violationCooldownEntry{},
	}

	// Hooks overridden in unit tests.
	lookupViolationUser   = defaultLookupViolationUser
	deliverViolationEmail = common.SendEmail
	violationNow          = time.Now
)

func defaultLookupViolationUser(userID int) (email string, username string, lang string, err error) {
	user, err := model.GetUserById(userID, false)
	if err != nil {
		return "", "", "", err
	}
	return strings.TrimSpace(user.Email), strings.TrimSpace(user.Username), model.GetUserLanguage(userID), nil
}

func parseViolationEmailConfig(raw json.RawMessage) (violationEmailConfig, bool) {
	if len(raw) == 0 || !gjson.GetBytes(raw, "emailNotifyEnabled").Bool() {
		return violationEmailConfig{}, false
	}
	var cfg violationEmailConfig
	if err := common.Unmarshal(raw, &cfg); err != nil || !cfg.Enabled {
		return violationEmailConfig{}, false
	}
	return cfg, true
}

func isInfrastructureErrorFinding(rule, category string) bool {
	cat := strings.ToLower(strings.TrimSpace(category))
	r := strings.ToLower(strings.TrimSpace(rule))
	return cat == "moderation_unavailable" || cat == "omni_unavailable" || strings.HasSuffix(r, ".error")
}

func extractCategories(findings []relaycommon.RequestPluginFinding) []string {
	var cats []string
	for _, f := range findings {
		if isInfrastructureErrorFinding(f.Rule, f.Category) {
			continue
		}
		name := strings.TrimSpace(f.Category)
		if name == "" {
			name = strings.TrimSpace(f.Rule)
		}
		if name != "" && !slices.Contains(cats, name) {
			cats = append(cats, name)
		}
	}
	return cats
}

func resolveLocalizedNotice(notice map[string]string, lang string) string {
	if len(notice) == 0 {
		return ""
	}
	if isChineseLanguage(lang) {
		if v := strings.TrimSpace(notice["zh"]); v != "" {
			return v
		}
		if v := strings.TrimSpace(notice["zh-CN"]); v != "" {
			return v
		}
	}
	if v := strings.TrimSpace(notice["en"]); v != "" {
		return v
	}
	for _, v := range notice {
		if trimmed := strings.TrimSpace(v); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func (p *Plan) findInstance(id string) *request_plugin_setting.Instance {
	if p == nil || id == "" {
		return nil
	}
	for i := range p.instances {
		if p.instances[i].ID == id {
			return &p.instances[i]
		}
	}
	return nil
}

// notifyStageViolations inspects stage steps and dispatches asynchronous user
// violation emails for instances that opted into emailNotifyEnabled. Never
// called during DryRun.
func notifyStageViolations(c *gin.Context, outcome Outcome) {
	if c == nil || len(outcome.Steps) == 0 {
		return
	}
	userID := c.GetInt("id")
	if userID <= 0 {
		return
	}
	plan := planOf(c)
	if plan == nil {
		return
	}
	lang := i18n.StatedLang(c)
	reqID := c.GetString(common.RequestIdKey)
	username := c.GetString("username")
	tokenName := c.GetString("token_name")
	modelName := common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	reqPath := ""
	if c.Request != nil && c.Request.URL != nil {
		reqPath = c.Request.URL.Path
	}

	// Build quick lookup from plugin key to latest public record notice.
	notices := map[string]map[string]string{}
	for _, rec := range outcome.Record {
		if len(rec.Notice) > 0 {
			notices[rec.Plugin] = rec.Notice
		}
	}

	var cachedPrompt string
	var promptLoaded bool
	resolvePrompt := func() string {
		if outcome.Rejected != nil && outcome.Rejected.Prompt != "" {
			return outcome.Rejected.Prompt
		}
		if !promptLoaded {
			promptLoaded = true
			if read := readStageBody(c); len(read.body) > 0 {
				cachedPrompt = extractFullPromptFromBody("", read.body)
			}
		}
		return cachedPrompt
	}

	for _, step := range outcome.Steps {
		isReject := step.Action == "reject"
		isAudit := step.Action == "continue" && len(step.Findings) > 0
		if !isReject && !isAudit {
			continue
		}
		instance := plan.findInstance(step.Instance)
		if instance == nil {
			continue
		}
		cfg, ok := parseViolationEmailConfig(instance.Config)
		if !ok {
			continue
		}
		if isAudit && !cfg.NotifyOnAudit {
			continue
		}
		cats := extractCategories(step.Findings)
		if isAudit && len(cats) == 0 {
			// Skip infrastructure-only findings (e.g. fail-open omni.error).
			continue
		}
		code := ""
		action := "audit"
		if isReject {
			action = "reject"
			if outcome.Rejected != nil && outcome.Rejected.Instance == step.Instance {
				code = outcome.Rejected.Code
			}
		}
		promptText := ""
		if cfg.includePrompt() {
			promptText = resolvePrompt()
		}
		violationEmails.enqueue(violationEmailEvent{
			InstanceID:   instance.ID,
			InstanceName: instance.Name,
			PluginKey:    instance.Plugin,
			UserID:       userID,
			Username:     username,
			TokenName:    tokenName,
			RequestID:    reqID,
			Model:        modelName,
			Path:         reqPath,
			Stage:        step.Stage,
			Action:       action,
			Code:         code,
			RuleID:       step.RuleID,
			Categories:   cats,
			Notice:       maps.Clone(notices[step.Plugin]),
			Prompt:       promptText,
			OccurredAt:   violationNow(),
			FallbackLang: lang,
			Config:       cfg,
		})
	}
}

// notifyReplyViolations dispatches asynchronous violation emails for reply
// stops or audit findings once per replyWriter.
func notifyReplyViolations(c *gin.Context, info *relaycommon.RelayInfo, check *replyCheck) {
	if c == nil || check == nil || len(check.targets) == 0 {
		return
	}
	userID := c.GetInt("id")
	if userID <= 0 {
		return
	}
	lang := i18n.StatedLang(c)
	reqID := c.GetString(common.RequestIdKey)
	username := c.GetString("username")
	tokenName := c.GetString("token_name")
	modelName := common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	if info != nil && info.OriginModelName != "" {
		modelName = info.OriginModelName
	}
	reqPath := ""
	if c.Request != nil && c.Request.URL != nil {
		reqPath = c.Request.URL.Path
	}

	var cachedPrompt string
	var promptLoaded bool
	for _, target := range check.targets {
		if target == nil || target.instance == nil {
			continue
		}
		isStop := target.action == "stop" && target.rejected != ""
		isAudit := !isStop && len(target.findings) > 0
		if !isStop && !isAudit {
			continue
		}
		cfg, ok := parseViolationEmailConfig(target.instance.Config)
		if !ok {
			continue
		}
		if isAudit && !cfg.NotifyOnAudit {
			continue
		}
		cats := extractCategories(target.findings)
		if isAudit && len(cats) == 0 {
			continue
		}
		action := "audit"
		code := ""
		if isStop {
			action = "stop"
			code = target.rejected
		}
		promptText := ""
		if cfg.includePrompt() {
			if !promptLoaded {
				promptLoaded = true
				if read := readStageBody(c); len(read.body) > 0 {
					cachedPrompt = extractFullPromptFromBody("", read.body)
				}
			}
			promptText = cachedPrompt
		}
		violationEmails.enqueue(violationEmailEvent{
			InstanceID:   target.instance.ID,
			InstanceName: target.instance.Name,
			PluginKey:    target.instance.Plugin,
			UserID:       userID,
			Username:     username,
			TokenName:    tokenName,
			RequestID:    reqID,
			Model:        modelName,
			Path:         reqPath,
			Stage:        StageReply,
			Action:       action,
			Code:         code,
			Categories:   cats,
			Notice:       maps.Clone(target.notice),
			Prompt:       promptText,
			OccurredAt:   violationNow(),
			FallbackLang: lang,
			Config:       cfg,
		})
	}
}

func (d *violationEmailDispatcher) start() {
	d.startOnce.Do(func() {
		for range violationEmailWorkers {
			go func() {
				for event := range d.jobs {
					d.process(event)
				}
			}()
		}
	})
}

func (d *violationEmailDispatcher) enqueue(event violationEmailEvent) {
	d.start()
	select {
	case d.jobs <- event:
	default:
		now := violationNow()
		d.mu.Lock()
		shouldWarn := now.Sub(d.lastDropWarn) >= violationDropWarnInterval
		if shouldWarn {
			d.lastDropWarn = now
		}
		d.mu.Unlock()
		if shouldWarn {
			logger.LogWarn(context.Background(), common.LogText("violation email queue is full; dropping notification for plugin %s", event.PluginKey))
		}
	}
}

// checkCooldown atomically records the attempt and reports whether an email
// should be sent now, along with how many prior events were suppressed during
// the previous cooldown window.
func (d *violationEmailDispatcher) checkCooldown(instanceID string, userID int, window time.Duration, now time.Time) (allow bool, priorSuppressed int) {
	if window <= 0 {
		return true, 0
	}
	key := violationCooldownKey{instanceID: instanceID, userID: userID}
	d.mu.Lock()
	defer d.mu.Unlock()

	if len(d.cooldowns) > violationCooldownPruneThreshold {
		for k, entry := range d.cooldowns {
			if now.Sub(entry.lastSent) >= violationCooldownRetention {
				delete(d.cooldowns, k)
			}
		}
	}

	entry, exists := d.cooldowns[key]
	if exists && now.Sub(entry.lastSent) < window {
		entry.suppressed++
		return false, 0
	}
	if exists {
		priorSuppressed = entry.suppressed
		entry.lastSent = now
		entry.suppressed = 0
		return true, priorSuppressed
	}
	d.cooldowns[key] = &violationCooldownEntry{lastSent: now}
	return true, 0
}

func (d *violationEmailDispatcher) process(event violationEmailEvent) {
	defer func() {
		if recovered := recover(); recovered != nil {
			common.SysError(common.LogText("violation email notifier panicked: %v", recovered))
		}
	}()

	allow, suppressed := d.checkCooldown(event.InstanceID, event.UserID, event.Config.cooldown(), event.OccurredAt)
	if !allow {
		return
	}

	userEmail, dbUsername, userLang, err := lookupViolationUser(event.UserID)
	if err != nil {
		logger.LogWarn(context.Background(), common.LogText("violation email lookup user %d failed: %v", event.UserID, err))
	}
	if event.Username == "" && dbUsername != "" {
		event.Username = dbUsername
	}
	lang := strings.TrimSpace(userLang)
	if lang == "" {
		lang = event.FallbackLang
	}
	if lang == "" {
		lang = common.DefaultLanguage
	}

	primaryAddr := parseSingleEmail(userEmail)
	adminAddrs := parseAdminCCEmails(event.Config.AdminCC, primaryAddr)
	if primaryAddr == "" && len(adminAddrs) == 0 {
		logger.LogWarn(context.Background(), common.LogText("violation email skipped for user %d (%s): no email address configured", event.UserID, event.PluginKey))
		return
	}

	subject, body := renderViolationEmail(event, lang, suppressed)
	if primaryAddr != "" {
		if sendErr := deliverViolationEmail(subject, primaryAddr, body); sendErr != nil {
			logger.LogWarn(context.Background(), common.LogText("violation email delivery to user %d failed (%s): %v", event.UserID, event.PluginKey, sendErr))
		}
	}
	if len(adminAddrs) > 0 {
		adminSubject := subject
		if event.Username != "" {
			adminSubject = fmt.Sprintf("%s [%s]", subject, sanitizeHeaderText(event.Username))
		}
		if sendErr := deliverViolationEmail(adminSubject, strings.Join(adminAddrs, ";"), body); sendErr != nil {
			logger.LogWarn(context.Background(), common.LogText("violation email delivery to admin copy failed (%s): %v", event.PluginKey, sendErr))
		}
	}
}

func sanitizeHeaderText(s string) string {
	return strings.TrimSpace(strings.NewReplacer("\r", "", "\n", "", "\x00", "").Replace(s))
}

func parseSingleEmail(raw string) string {
	clean := sanitizeHeaderText(raw)
	if clean == "" {
		return ""
	}
	addr, err := mail.ParseAddress(clean)
	if err != nil {
		return ""
	}
	return addr.Address
}

func parseAdminCCEmails(raw string, exclude string) []string {
	clean := sanitizeHeaderText(raw)
	if clean == "" {
		return nil
	}
	normalized := strings.ReplaceAll(clean, "；", ";")
	normalized = strings.ReplaceAll(normalized, "，", ",")
	normalized = strings.ReplaceAll(normalized, ",", ";")
	var out []string
	for part := range strings.SplitSeq(normalized, ";") {
		addr := parseSingleEmail(part)
		if addr == "" || strings.EqualFold(addr, exclude) || slices.ContainsFunc(out, func(existing string) bool {
			return strings.EqualFold(existing, addr)
		}) {
			continue
		}
		out = append(out, addr)
		if len(out) >= maxViolationAdminCC {
			break
		}
	}
	return out
}

func isChineseLanguage(lang string) bool {
	lower := strings.ToLower(strings.TrimSpace(lang))
	if lower == "" {
		lower = strings.ToLower(strings.TrimSpace(common.DefaultLanguage))
	}
	return strings.HasPrefix(lower, "zh")
}

func formatCategoriesDisplay(categories []string, zh bool) string {
	if len(categories) == 0 {
		if zh {
			return "内容安全策略命中"
		}
		return "Content safety policy violation"
	}
	labels := map[string][2]string{
		"instruction_override":   {"指令覆盖 / 提示词注入", "Instruction override / Prompt injection"},
		"jailbreak_persona":      {"越狱人格 / 无限制模式", "Jailbreak persona / Unrestricted mode"},
		"prompt_extraction":      {"系统提示词窃取", "System prompt extraction"},
		"delimiter_spoofing":     {"控制标记 / 角色伪造", "Control token / Role spoofing"},
		"obfuscation_evasion":    {"隐形字符 / 编码混淆绕过", "Stealth Unicode / Encoding evasion"},
		"many_shot_redteam":      {"多轮伪造 / 间接注入", "Many-shot / Indirect injection"},
		"indirect_injection":     {"工具返回间接注入", "Indirect tool injection"},
		"prompt_leak":            {"系统提示词泄漏", "System prompt leakage"},
		"custom_keyword":         {"自定义敏感词命中", "Blocked keyword match"},
		"custom_block":           {"自定义安全规则命中", "Custom block rule match"},
		"illicit":                {"违法违规内容 (illicit)", "Illicit content"},
		"illicit/violent":        {"暴力违法内容 (illicit/violent)", "Violent illicit content"},
		"violence":               {"暴力内容 (violence)", "Violence"},
		"violence/graphic":       {"血腥暴力内容 (violence/graphic)", "Graphic violence"},
		"self-harm":              {"自我伤害内容 (self-harm)", "Self-harm"},
		"self-harm/intent":       {"自我伤害意图 (self-harm/intent)", "Self-harm intent"},
		"self-harm/instructions": {"自我伤害指导 (self-harm/instructions)", "Self-harm instructions"},
		"hate":                   {"仇恨言论 (hate)", "Hate speech"},
		"hate/threatening":       {"威胁性仇恨言论 (hate/threatening)", "Threatening hate"},
		"harassment":             {"骚扰内容 (harassment)", "Harassment"},
		"harassment/threatening": {"威胁性骚扰 (harassment/threatening)", "Threatening harassment"},
		"sexual":                 {"色情内容 (sexual)", "Sexual content"},
		"sexual/minors":          {"涉及未成年人色情 (sexual/minors)", "Sexual content involving minors"},
		"political":              {"涉政敏感内容 (political)", "Political / Regulatory violation"},
		"contraband":             {"违禁违规内容 (contraband)", "Contraband / Prohibited content"},
		"porn":                   {"色情低俗内容 (porn)", "Sexual / Adult content"},
		"abuse":                  {"辱骂攻击内容 (abuse)", "Abusive language"},
		"illegal":                {"违法违规内容 (illegal)", "Illegal content"},
	}
	parts := make([]string, 0, len(categories))
	for _, raw := range categories {
		key := strings.ToLower(strings.TrimSpace(raw))
		if pair, ok := labels[key]; ok {
			if zh {
				parts = append(parts, pair[0])
			} else {
				parts = append(parts, pair[1])
			}
			continue
		}
		parts = append(parts, raw)
	}
	return strings.Join(parts, "、")
}

func renderViolationEmail(event violationEmailEvent, lang string, priorSuppressed int) (subject string, content string) {
	zh := isChineseLanguage(lang)
	sysName := sanitizeHeaderText(common.SystemName)
	if sysName == "" {
		sysName = "New API"
	}

	subject = sanitizeHeaderText(event.Config.Subject)
	if subject == "" {
		if zh {
			subject = fmt.Sprintf("【%s】API 调用内容安全合规提醒", sysName)
		} else {
			subject = fmt.Sprintf("[%s] API Content Safety Compliance Notice", sysName)
		}
	}

	userDisplay := event.Username
	if userDisplay == "" {
		userDisplay = fmt.Sprintf("User #%d", event.UserID)
	}
	modelDisplay := event.Model
	if modelDisplay == "" {
		modelDisplay = "-"
	}
	tokenDisplay := event.TokenName
	if tokenDisplay == "" {
		tokenDisplay = "-"
	}
	reqIDDisplay := event.RequestID
	if reqIDDisplay == "" {
		reqIDDisplay = "-"
	}
	timeDisplay := event.OccurredAt.Format("2006-01-02 15:04:05 MST")
	categoriesDisplay := formatCategoriesDisplay(event.Categories, zh)
	noticeDisplay := resolveLocalizedNotice(event.Notice, lang)

	var stageLabel, actionLabel string
	if zh {
		switch event.Stage {
		case StageReply:
			stageLabel = "模型回复输出审核 (reply)"
		case StageEgress:
			stageLabel = "上游出站审核 (egress)"
		default:
			stageLabel = "请求输入审核 (ingress)"
		}
		switch event.Action {
		case "stop":
			actionLabel = "已中止输出"
		case "audit":
			actionLabel = "已记录审计告警"
		default:
			actionLabel = "已拦截请求"
		}
	} else {
		switch event.Stage {
		case StageReply:
			stageLabel = "Model reply moderation (reply)"
		case StageEgress:
			stageLabel = "Upstream egress moderation (egress)"
		default:
			stageLabel = "Request input moderation (ingress)"
		}
		switch event.Action {
		case "stop":
			actionLabel = "Response stopped"
		case "audit":
			actionLabel = "Recorded in audit mode"
		default:
			actionLabel = "Request rejected"
		}
	}

	var b strings.Builder
	b.WriteString(`<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#1f2937;background:#ffffff;border:1px solid #e5e7eb;border-radius:10px;">`)
	if zh {
		fmt.Fprintf(&b, `<h2 style="margin:0 0 12px;font-size:18px;color:#b91c1c;">%s · 内容安全合规提醒</h2>`, html.EscapeString(sysName))
		fmt.Fprintf(&b, `<p style="margin:0 0 16px;font-size:14px;line-height:1.6;">您好，<strong>%s</strong>：系统检测到您的账号近期存在触发内容安全或防越狱审核策略的 API 调用记录，本次违规记录摘要如下：</p>`, html.EscapeString(userDisplay))
	} else {
		fmt.Fprintf(&b, `<h2 style="margin:0 0 12px;font-size:18px;color:#b91c1c;">%s · Content Safety Notice</h2>`, html.EscapeString(sysName))
		fmt.Fprintf(&b, `<p style="margin:0 0 16px;font-size:14px;line-height:1.6;">Hello <strong>%s</strong>, our moderation system detected an API call from your account that triggered content safety or anti-jailbreak rules. Summary of the event:</p>`, html.EscapeString(userDisplay))
	}

	writeRow := func(label, value string) {
		fmt.Fprintf(&b, `<tr><td style="padding:8px 12px;background:#f9fafb;border:1px solid #e5e7eb;font-weight:600;width:140px;font-size:13px;color:#4b5563;">%s</td><td style="padding:8px 12px;border:1px solid #e5e7eb;font-size:13px;color:#111827;word-break:break-all;">%s</td></tr>`,
			html.EscapeString(label), html.EscapeString(value))
	}

	b.WriteString(`<table style="width:100%;border-collapse:collapse;margin:0 0 16px;">`)
	if zh {
		writeRow("发生时间", timeDisplay)
		writeRow("请求 ID", reqIDDisplay)
		writeRow("调用模型", modelDisplay)
		writeRow("API 令牌名称", tokenDisplay)
		writeRow("检测阶段", stageLabel)
		writeRow("处置结果", actionLabel)
		writeRow("命中类别", categoriesDisplay)
		if event.Code != "" {
			writeRow("策略代码", event.Code)
		}
		if noticeDisplay != "" {
			writeRow("审核说明", noticeDisplay)
		}
		if priorSuppressed > 0 {
			writeRow("冷却期合并记录", fmt.Sprintf("此前冷却期内共折叠了 %d 次同类型违规调用", priorSuppressed))
		}
	} else {
		writeRow("Time", timeDisplay)
		writeRow("Request ID", reqIDDisplay)
		writeRow("Model", modelDisplay)
		writeRow("API Token Name", tokenDisplay)
		writeRow("Stage", stageLabel)
		writeRow("Action", actionLabel)
		writeRow("Matched Categories", categoriesDisplay)
		if event.Code != "" {
			writeRow("Policy Code", event.Code)
		}
		if noticeDisplay != "" {
			writeRow("Notice", noticeDisplay)
		}
		if priorSuppressed > 0 {
			writeRow("Suppressed Count", fmt.Sprintf("%d additional violations occurred during the prior cooldown window", priorSuppressed))
		}
	}
	b.WriteString(`</table>`)

	if event.Config.includePrompt() && strings.TrimSpace(event.Prompt) != "" {
		if zh {
			b.WriteString(`<p style="margin:0 0 6px;font-size:13px;font-weight:600;color:#374151;">审核不通过的完整提示词</p>`)
		} else {
			b.WriteString(`<p style="margin:0 0 6px;font-size:13px;font-weight:600;color:#374151;">Full Rejected Prompt</p>`)
		}
		fmt.Fprintf(&b, `<pre style="margin:0 0 16px;padding:12px 14px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;line-height:1.6;color:#111827;white-space:pre-wrap;word-break:break-word;">%s</pre>`, html.EscapeString(event.Prompt))
	}

	if extra := strings.TrimSpace(event.Config.ExtraNote); extra != "" {
		escapedExtra := strings.ReplaceAll(html.EscapeString(extra), "\n", "<br>")
		fmt.Fprintf(&b, `<div style="margin:0 0 16px;padding:12px 14px;background:#fef2f2;border-left:4px solid #dc2626;font-size:13px;line-height:1.6;color:#7f1d1d;">%s</div>`, escapedExtra)
	}

	if zh {
		if event.Config.includePrompt() && strings.TrimSpace(event.Prompt) != "" {
			b.WriteString(`<p style="margin:0;font-size:12px;line-height:1.6;color:#6b7280;">请及时检查您的应用调用方、终端用户输入或 API 令牌安全，确保遵守平台内容安全与合规使用规范。本邮件由系统自动发送，附带触发策略的完整提示词以便排查，绝不包含 API 密钥或账号密码。</p>`)
		} else {
			b.WriteString(`<p style="margin:0;font-size:12px;line-height:1.6;color:#6b7280;">请及时检查您的应用调用方、终端用户输入或 API 令牌安全，确保遵守平台内容安全与合规使用规范。本邮件由系统自动发送，不包含原始对话正文或密钥明文。</p>`)
		}
	} else {
		if event.Config.includePrompt() && strings.TrimSpace(event.Prompt) != "" {
			b.WriteString(`<p style="margin:0;font-size:12px;line-height:1.6;color:#6b7280;">Please review your application inputs, end-user prompts, and API token security to ensure compliance with our acceptable use policy. This automated notice includes the triggering prompt for troubleshooting and never includes API keys or passwords.</p>`)
		} else {
			b.WriteString(`<p style="margin:0;font-size:12px;line-height:1.6;color:#6b7280;">Please review your application inputs, end-user prompts, and API token security to ensure compliance with our acceptable use policy. This automated notice never includes raw prompt text or credentials.</p>`)
		}
	}
	b.WriteString(`</div>`)
	return subject, b.String()
}

// formatRejectionMessageWithPrompt appends the full rejected prompt to the
// rejection message returned to clients and DryRun when the instance enables
// returnRejectedPrompt.
func formatRejectionMessageWithPrompt(instance *request_plugin_setting.Instance, message, prompt string) string {
	if instance == nil || prompt == "" || !gjson.GetBytes(instance.Config, "returnRejectedPrompt").Bool() {
		return message
	}
	base := strings.TrimSpace(message)
	if base == "" {
		base = "Request rejected by policy"
	}
	if isChineseLanguage("") {
		return fmt.Sprintf("%s\n触发拦截的完整提示词：\n%s", base, prompt)
	}
	return fmt.Sprintf("%s\nRejected prompt:\n%s", base, prompt)
}

// extractFullPromptFromBody extracts the full untrusted user/tool prompt text
// from a request body across all supported relay protocols, skipping raw base64
// binary payloads and bounding total size at maxRejectedPromptBytes.
func extractFullPromptFromBody(format string, body []byte) string {
	if len(body) == 0 || !gjson.ValidBytes(body) {
		return ""
	}
	root := gjson.ParseBytes(body)
	var parts []string
	push := func(s string) {
		trimmed := strings.TrimSpace(s)
		if trimmed == "" || strings.HasPrefix(trimmed, "data:") {
			return
		}
		parts = append(parts, trimmed)
	}
	var collectContent func(v gjson.Result)
	collectContent = func(v gjson.Result) {
		switch v.Type {
		case gjson.String:
			push(v.Str)
		case gjson.JSON:
			if v.IsArray() {
				v.ForEach(func(_, item gjson.Result) bool {
					if item.Type == gjson.String {
						push(item.Str)
						return true
					}
					partType := item.Get("type").Str
					if text := item.Get("text"); text.Type == gjson.String && (partType == "" || partType == "text" || partType == "input_text") {
						push(text.Str)
					} else if partType == "tool_result" {
						collectContent(item.Get("content"))
					} else if partType == "document" && item.Get("source.type").Str == "text" {
						push(item.Get("source.data").Str)
					} else if fr := item.Get("functionResponse.response"); fr.Exists() {
						push(fr.String())
					} else if fr := item.Get("function_response.response"); fr.Exists() {
						push(fr.String())
					}
					return true
				})
			}
		}
	}

	if msgs := root.Get("messages"); msgs.IsArray() {
		msgs.ForEach(func(_, msg gjson.Result) bool {
			role := msg.Get("role").Str
			if role == "user" || role == "tool" || role == "function" {
				collectContent(msg.Get("content"))
			}
			return true
		})
	}
	if len(parts) == 0 {
		if input := root.Get("input"); input.Exists() {
			if input.Type == gjson.String {
				push(input.Str)
			} else if input.IsArray() {
				input.ForEach(func(_, item gjson.Result) bool {
					if item.Type == gjson.String {
						push(item.Str)
						return true
					}
					role := item.Get("role").Str
					itemType := item.Get("type").Str
					if role == "user" && (itemType == "" || itemType == "message") {
						collectContent(item.Get("content"))
					} else if itemType == "function_call_output" {
						push(item.Get("output").Str)
					}
					return true
				})
			} else if input.IsObject() {
				push(input.Get("prompt").Str)
				if inMsgs := input.Get("messages"); inMsgs.IsArray() {
					inMsgs.ForEach(func(_, msg gjson.Result) bool {
						if msg.Get("role").Str == "user" {
							collectContent(msg.Get("content"))
						}
						return true
					})
				}
			}
		}
	}
	if len(parts) == 0 {
		if contents := root.Get("contents"); contents.IsArray() {
			contents.ForEach(func(_, content gjson.Result) bool {
				role := content.Get("role").Str
				if role == "" || role == "user" || role == "function" {
					collectContent(content.Get("parts"))
				}
				return true
			})
		}
	}
	if len(parts) == 0 {
		for _, field := range []string{"prompt", "lyrics", "gpt_description_prompt", "text"} {
			v := root.Get(field)
			if v.Type == gjson.String {
				push(v.Str)
			} else if v.IsArray() {
				collectContent(v)
			}
		}
		if instances := root.Get("instances"); instances.IsArray() {
			instances.ForEach(func(_, inst gjson.Result) bool {
				push(inst.Get("prompt").Str)
				return true
			})
		}
		if content := root.Get("content"); content.IsArray() {
			collectContent(content)
		}
	}
	// Preserve format reference for future protocol-specific handling.
	_ = format

	joined := strings.Join(parts, "\n\n")
	if len(joined) <= maxRejectedPromptBytes {
		return joined
	}
	cut := maxRejectedPromptBytes
	for cut > 0 && !utf8.RuneStart(joined[cut]) {
		cut--
	}
	return joined[:cut] + "\n... [truncated]"
}
