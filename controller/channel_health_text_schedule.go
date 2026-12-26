package controller

import (
	"cmp"
	"context"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	channelhealth "github.com/QuantumNous/new-api/pkg/channel_health"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

const (
	maxChannelHealthTextTestRuns      = 20
	maxTextTestReplyPreviewRunes      = 400
	maxTextTestReasoningPreviewRunes  = 400
	channelHealthTextTestPollInterval = 15 * time.Second
)

// ChannelHealthTextTestItemResult records one channel+model intelligence/text
// probe outcome, including reasoning output preview, token breakdown, and
// optional expected-answer verification status.
type ChannelHealthTextTestItemResult struct {
	ChannelId        int    `json:"channel_id"`
	ChannelName      string `json:"channel_name"`
	ChannelType      int    `json:"channel_type"`
	ModelName        string `json:"model_name"`
	Success          bool   `json:"success"`
	AnswerMatched    *bool  `json:"answer_matched,omitempty"`
	LatencyMs        int64  `json:"latency_ms"`
	PromptTokens     int    `json:"prompt_tokens,omitempty"`
	CompletionTokens int    `json:"completion_tokens,omitempty"`
	ReasoningTokens  int    `json:"reasoning_tokens,omitempty"`
	ReasoningEffort  string `json:"reasoning_effort,omitempty"`
	ReplyPreview     string `json:"reply_preview,omitempty"`
	ReasoningPreview string `json:"reasoning_preview,omitempty"`
	StatusCode       int    `json:"status_code,omitempty"`
	ErrorCode        string `json:"error_code,omitempty"`
	ErrorMessage     string `json:"error_message,omitempty"`
	TestedAt         int64  `json:"tested_at"`
}

// ChannelHealthTextTestRun summarizes a single manual or scheduled text test batch.
type ChannelHealthTextTestRun struct {
	ID              string                            `json:"id"`
	Trigger         string                            `json:"trigger"` // "scheduled" | "manual"
	Prompt          string                            `json:"prompt"`
	ReasoningEffort string                            `json:"reasoning_effort,omitempty"`
	ThinkingBudget  *int                              `json:"thinking_budget,omitempty"`
	ExpectedAnswer  string                            `json:"expected_answer,omitempty"`
	MatchMode       string                            `json:"match_mode,omitempty"`
	StartedAt       int64                             `json:"started_at"`
	FinishedAt      int64                             `json:"finished_at"`
	DurationMs      int64                             `json:"duration_ms"`
	Total           int                               `json:"total"`
	Succeeded       int                               `json:"succeeded"`
	Failed          int                               `json:"failed"`
	Mismatched      int                               `json:"mismatched"`
	Items           []ChannelHealthTextTestItemResult `json:"items"`
}

// ChannelHealthTextTestChannelOption provides enabled channel metadata & models
// so the frontend dialog can pick models/channels and preview matched targets.
type ChannelHealthTextTestChannelOption struct {
	ID        int      `json:"id"`
	Name      string   `json:"name"`
	Type      int      `json:"type"`
	Status    int      `json:"status"`
	TestModel string   `json:"test_model,omitempty"`
	Models    []string `json:"models"`
}

type channelHealthTextTestTarget struct {
	Channel *model.Channel
	Model   string
}

type singleChannelTextTestOutcome struct {
	LatencyMs        int64
	ReplyPreview     string
	ReasoningPreview string
	PromptTokens     int
	CompletionTokens int
	ReasoningTokens  int
	StatusCode       int
	ErrorCode        string
	ErrorMessage     string
	RequestOK        bool
}

type channelHealthTextTestExecutor func(
	ctx context.Context,
	channel *model.Channel,
	testUserID int,
	modelName string,
	cfg operation_setting.ChannelHealthTextTestSetting,
) singleChannelTextTestOutcome

var (
	channelHealthTextTestRunning  atomic.Bool
	channelHealthTextTestRunsMu   sync.RWMutex
	channelHealthTextTestRuns     []ChannelHealthTextTestRun
	channelHealthTextTestTaskOnce sync.Once
	channelHealthTextTestRunSeq   atomic.Uint64
)

func recordChannelHealthTextTestRun(run ChannelHealthTextTestRun) {
	channelHealthTextTestRunsMu.Lock()
	channelHealthTextTestRuns = append(channelHealthTextTestRuns, run)
	if len(channelHealthTextTestRuns) > maxChannelHealthTextTestRuns {
		channelHealthTextTestRuns = channelHealthTextTestRuns[len(channelHealthTextTestRuns)-maxChannelHealthTextTestRuns:]
	}
	channelHealthTextTestRunsMu.Unlock()
}

func getChannelHealthTextTestRuns() []ChannelHealthTextTestRun {
	channelHealthTextTestRunsMu.RLock()
	defer channelHealthTextTestRunsMu.RUnlock()
	if len(channelHealthTextTestRuns) == 0 {
		return []ChannelHealthTextTestRun{}
	}
	out := make([]ChannelHealthTextTestRun, len(channelHealthTextTestRuns))
	for i := range channelHealthTextTestRuns {
		run := channelHealthTextTestRuns[len(channelHealthTextTestRuns)-1-i]
		run.Items = slices.Clone(run.Items)
		out[i] = run
	}
	return out
}

func resolveChannelHealthTextTestTargets(
	channels []*model.Channel,
	cfg operation_setting.ChannelHealthTextTestSetting,
) []channelHealthTextTestTarget {
	cfg = operation_setting.NormalizeChannelHealthTextTestSetting(cfg)

	channelFilter := make(map[int]struct{}, len(cfg.ChannelIDs))
	for _, id := range cfg.ChannelIDs {
		channelFilter[id] = struct{}{}
	}

	targets := make([]channelHealthTextTestTarget, 0, len(channels))
	for _, ch := range channels {
		if ch == nil || ch.Id <= 0 || ch.Status != common.ChannelStatusEnabled {
			continue
		}
		if len(channelFilter) > 0 {
			if _, ok := channelFilter[ch.Id]; !ok {
				continue
			}
		}

		configured := ch.GetModels()
		if len(cfg.Models) == 0 {
			modelName := pickDefaultChannelTextTestModel(ch, configured)
			if modelName != "" {
				targets = append(targets, channelHealthTextTestTarget{
					Channel: ch,
					Model:   modelName,
				})
			}
			continue
		}

		configuredSet := make(map[string]struct{}, len(configured))
		for _, m := range configured {
			trimmed := strings.TrimSpace(m)
			if trimmed != "" {
				configuredSet[trimmed] = struct{}{}
			}
		}
		for _, wanted := range cfg.Models {
			if _, supported := configuredSet[wanted]; supported {
				targets = append(targets, channelHealthTextTestTarget{
					Channel: ch,
					Model:   wanted,
				})
			}
		}
	}

	slices.SortFunc(targets, func(a, b channelHealthTextTestTarget) int {
		if r := cmp.Compare(a.Channel.Id, b.Channel.Id); r != 0 {
			return r
		}
		return cmp.Compare(a.Model, b.Model)
	})
	return targets
}

func pickDefaultChannelTextTestModel(ch *model.Channel, configured []string) string {
	if ch == nil {
		return ""
	}
	if ch.TestModel != nil && strings.TrimSpace(*ch.TestModel) != "" {
		return strings.TrimSpace(*ch.TestModel)
	}
	disabled := ch.GetDisabledModels()
	for _, m := range configured {
		trimmed := strings.TrimSpace(m)
		if trimmed == "" {
			continue
		}
		if _, isDisabled := disabled[trimmed]; !isDisabled {
			return trimmed
		}
	}
	for _, m := range configured {
		if trimmed := strings.TrimSpace(m); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func resolveTextTestStream(channel *model.Channel, streamMode string) bool {
	switch streamMode {
	case operation_setting.TextTestStreamEnabled:
		return true
	case operation_setting.TextTestStreamDisabled:
		return false
	default:
		return shouldUseStreamForAutomaticChannelTest(channel)
	}
}

func executeSingleChannelTextTest(
	ctx context.Context,
	channel *model.Channel,
	testUserID int,
	modelName string,
	cfg operation_setting.ChannelHealthTextTestSetting,
) singleChannelTextTestOutcome {
	isStream := resolveTextTestStream(channel, cfg.StreamMode)
	started := time.Now()
	res := testChannelWithOptions(
		ctx,
		channel,
		testUserID,
		modelName,
		cfg.EndpointType,
		isStream,
		channelTestCustomOptions{
			Prompt:          cfg.Prompt,
			SystemPrompt:    cfg.SystemPrompt,
			MaxTokens:       uint(cfg.MaxTokens),
			ReasoningEffort: cfg.ReasoningEffort,
			ThinkingBudget:  cfg.ThinkingBudget,
			Temperature:     cfg.Temperature,
			TopP:            cfg.TopP,
		},
	)
	latencyMs := max(time.Since(started).Milliseconds(), int64(1))
	if res.localErr == nil && res.newAPIError == nil {
		reply, reasoningText := extractTestResponsePreviews(res.responseBody, isStream)
		out := singleChannelTextTestOutcome{
			LatencyMs:        latencyMs,
			ReplyPreview:     reply,
			ReasoningPreview: reasoningText,
			StatusCode:       http.StatusOK,
			RequestOK:        true,
		}
		if res.usage != nil {
			out.PromptTokens = res.usage.PromptTokens
			out.CompletionTokens = res.usage.CompletionTokens
			out.ReasoningTokens = res.usage.CompletionTokenDetails.ReasoningTokens
		}
		return out
	}

	statusCode := 0
	errorCode := "channel_test_failed"
	errorMsg := ""
	if res.newAPIError != nil {
		statusCode = res.newAPIError.StatusCode
		if code := strings.TrimSpace(string(res.newAPIError.GetErrorCode())); code != "" {
			errorCode = code
		}
		errorMsg = strings.TrimSpace(common.PublicError(res.newAPIError).Error())
	} else if res.localErr != nil {
		errorMsg = strings.TrimSpace(common.PublicError(res.localErr).Error())
	}
	return singleChannelTextTestOutcome{
		LatencyMs:    latencyMs,
		StatusCode:   statusCode,
		ErrorCode:    errorCode,
		ErrorMessage: truncatePreviewText(errorMsg, maxTextTestReplyPreviewRunes),
		RequestOK:    false,
	}
}

func extractTestReplyPreview(respBody []byte, isStream bool) string {
	reply, _ := extractTestResponsePreviews(respBody, isStream)
	return reply
}

// extractTestResponsePreviews extracts both the visible answer text and any
// reasoning / thinking trace from OpenAI Chat, OpenAI Responses, Claude, and
// Gemini responses (both non-stream JSON and SSE streams).
func extractTestResponsePreviews(respBody []byte, isStream bool) (replyPreview string, reasoningPreview string) {
	if len(respBody) == 0 {
		return "", ""
	}
	if isStream {
		var replySB, reasonSB strings.Builder
		for line := range strings.SplitSeq(string(respBody), "\n") {
			trimmed := strings.TrimSpace(line)
			data, ok := strings.CutPrefix(trimmed, "data:")
			if !ok {
				continue
			}
			data = strings.TrimSpace(data)
			if data == "" || data == "[DONE]" {
				continue
			}
			chunk := []byte(data)
			r, th := extractJSONPreviews(chunk, true)
			if r != "" && replySB.Len() < maxTextTestReplyPreviewRunes*4 {
				replySB.WriteString(r)
			}
			if th != "" && reasonSB.Len() < maxTextTestReasoningPreviewRunes*4 {
				reasonSB.WriteString(th)
			}
		}
		reply := truncatePreviewText(replySB.String(), maxTextTestReplyPreviewRunes)
		reason := truncatePreviewText(reasonSB.String(), maxTextTestReasoningPreviewRunes)
		if reply != "" || reason != "" {
			return reply, reason
		}
	}

	reply, reason := extractJSONPreviews(respBody, false)
	return truncatePreviewText(reply, maxTextTestReplyPreviewRunes), truncatePreviewText(reason, maxTextTestReasoningPreviewRunes)
}

func extractJSONPreviews(raw []byte, isDelta bool) (string, string) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || (trimmed[0] != '{' && trimmed[0] != '[') {
		return "", ""
	}

	var reply, reason string
	if isDelta {
		// SSE stream event types (OpenAI Responses, Claude, OpenAI Chat, Gemini)
		evType := ojson.GetBytes(raw, "type").String()
		switch evType {
		case "response.reasoning_summary_text.delta", "response.reasoning_text.delta":
			if d := ojson.GetBytes(raw, "delta"); d.Exists() && d.Type == ojson.String {
				return "", d.String()
			}
		case "response.output_text.delta":
			if d := ojson.GetBytes(raw, "delta"); d.Exists() && d.Type == ojson.String {
				return d.String(), ""
			}
		case "content_block_delta":
			deltaType := ojson.GetBytes(raw, "delta.type").String()
			if deltaType == "thinking_delta" {
				return "", ojson.GetBytes(raw, "delta.thinking").String()
			}
			if deltaType == "text_delta" {
				return ojson.GetBytes(raw, "delta.text").String(), ""
			}
		}

		for _, p := range []string{"choices.0.delta.reasoning_content", "choices.0.delta.reasoning", "delta.thinking"} {
			if val := ojson.GetBytes(raw, p); val.Exists() && val.Type == ojson.String && val.String() != "" {
				reason = val.String()
				break
			}
		}
		for _, p := range []string{"choices.0.delta.content", "delta.text"} {
			if val := ojson.GetBytes(raw, p); val.Exists() && val.Type == ojson.String && val.String() != "" {
				reply = val.String()
				break
			}
		}
		if reply == "" && reason == "" {
			reply, reason = extractGeminiPartsPreview(raw)
		}
		return reply, reason
	}

	// Non-streaming JSON responses:
	// 1. OpenAI Chat completion
	if val := ojson.GetBytes(raw, "choices.0.message.reasoning_content"); val.Exists() && val.Type == ojson.String {
		reason = val.String()
	} else if val := ojson.GetBytes(raw, "choices.0.message.reasoning"); val.Exists() && val.Type == ojson.String {
		reason = val.String()
	}
	if val := ojson.GetBytes(raw, "choices.0.message.content"); val.Exists() && val.Type == ojson.String {
		reply = val.String()
	}
	if reply != "" || reason != "" {
		return reply, reason
	}

	// 2. Claude Messages API (content array with "thinking" and "text" blocks)
	if contentArr := ojson.GetBytes(raw, "content"); contentArr.Exists() && contentArr.IsArray() {
		var replySB, reasonSB strings.Builder
		contentArr.ForEach(func(_, block ojson.Result) bool {
			switch block.Get("type").String() {
			case "thinking":
				if txt := block.Get("thinking").String(); txt != "" {
					reasonSB.WriteString(txt)
				}
			case "text":
				if txt := block.Get("text").String(); txt != "" {
					replySB.WriteString(txt)
				}
			}
			return true
		})
		if replySB.Len() > 0 || reasonSB.Len() > 0 {
			return replySB.String(), reasonSB.String()
		}
	}

	// 3. OpenAI Responses API (output array + output_text)
	if outText := ojson.GetBytes(raw, "output_text"); outText.Exists() && outText.Type == ojson.String && outText.String() != "" {
		reply = outText.String()
	}
	if outputArr := ojson.GetBytes(raw, "output"); outputArr.Exists() && outputArr.IsArray() {
		var replySB, reasonSB strings.Builder
		outputArr.ForEach(func(_, item ojson.Result) bool {
			itemType := item.Get("type").String()
			switch itemType {
			case "reasoning":
				item.Get("summary").ForEach(func(_, s ojson.Result) bool {
					if txt := s.Get("text").String(); txt != "" {
						reasonSB.WriteString(txt)
					}
					return true
				})
			case "message":
				item.Get("content").ForEach(func(_, c ojson.Result) bool {
					if txt := c.Get("text").String(); txt != "" {
						replySB.WriteString(txt)
					}
					return true
				})
			}
			return true
		})
		if reply == "" {
			reply = replySB.String()
		}
		if reason == "" {
			reason = reasonSB.String()
		}
		if reply != "" || reason != "" {
			return reply, reason
		}
	}

	// 4. Gemini GenerateContent (candidates[0].content.parts with thought:true vs normal text)
	return extractGeminiPartsPreview(raw)
}

func extractGeminiPartsPreview(raw []byte) (string, string) {
	parts := ojson.GetBytes(raw, "candidates.0.content.parts")
	if !parts.Exists() || !parts.IsArray() {
		return "", ""
	}
	var replySB, reasonSB strings.Builder
	parts.ForEach(func(_, part ojson.Result) bool {
		txt := part.Get("text").String()
		if txt == "" {
			return true
		}
		if part.Get("thought").Bool() {
			reasonSB.WriteString(txt)
		} else {
			replySB.WriteString(txt)
		}
		return true
	})
	return replySB.String(), reasonSB.String()
}

// evaluateTextTestAnswer verifies a model's visible reply against an optional
// expected answer specification. Returns nil when no validation is configured.
func evaluateTextTestAnswer(reply, expected, matchMode string) *bool {
	expected = strings.TrimSpace(expected)
	if expected == "" || matchMode == operation_setting.TextTestMatchNone {
		return nil
	}
	normalizedReply := strings.TrimSpace(reply)
	var matched bool
	switch matchMode {
	case operation_setting.TextTestMatchExact:
		lowerReply := strings.ToLower(normalizedReply)
		for candidate := range strings.SplitSeq(expected, "|") {
			c := strings.TrimSpace(candidate)
			if c != "" && lowerReply == strings.ToLower(c) {
				matched = true
				break
			}
		}
	case operation_setting.TextTestMatchRegex:
		if re, err := regexp.Compile(expected); err == nil {
			matched = re.MatchString(normalizedReply)
		}
	default: // contains (pipe-separated OR alternatives, case-insensitive)
		lowerReply := strings.ToLower(normalizedReply)
		for candidate := range strings.SplitSeq(expected, "|") {
			c := strings.TrimSpace(candidate)
			if c != "" && strings.Contains(lowerReply, strings.ToLower(c)) {
				matched = true
				break
			}
		}
	}
	return &matched
}

func truncatePreviewText(raw string, maxRunes int) string {
	cleaned := strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(raw, "\r", " "), "\n", " "))
	if cleaned == "" {
		return ""
	}
	runes := []rune(cleaned)
	if len(runes) <= maxRunes {
		return cleaned
	}
	return string(runes[:maxRunes-1]) + "…"
}

func runChannelHealthTextTestBatch(
	ctx context.Context,
	cfg operation_setting.ChannelHealthTextTestSetting,
	targets []channelHealthTextTestTarget,
	testUserID int,
	trigger string,
	store *channelhealth.Store,
	execFn channelHealthTextTestExecutor,
) ChannelHealthTextTestRun {
	cfg = operation_setting.NormalizeChannelHealthTextTestSetting(cfg)
	started := time.Now()
	runID := fmt.Sprintf("tt_%d_%d", started.Unix(), channelHealthTextTestRunSeq.Add(1))
	run := ChannelHealthTextTestRun{
		ID:              runID,
		Trigger:         trigger,
		Prompt:          cfg.Prompt,
		ReasoningEffort: cfg.ReasoningEffort,
		ThinkingBudget:  cfg.ThinkingBudget,
		ExpectedAnswer:  cfg.ExpectedAnswer,
		MatchMode:       cfg.MatchMode,
		StartedAt:       started.Unix(),
		Total:           len(targets),
		Items:           make([]ChannelHealthTextTestItemResult, len(targets)),
	}
	if len(targets) == 0 {
		run.FinishedAt = time.Now().Unix()
		run.DurationMs = max(time.Since(started).Milliseconds(), int64(1))
		return run
	}

	concurrency := min(max(cfg.Concurrency, 1), len(targets))
	timeout := time.Duration(cfg.TimeoutSeconds) * time.Second
	sem := make(chan struct{}, concurrency)

	var wg sync.WaitGroup
	for i, target := range targets {
		sem <- struct{}{}
		wg.Go(func() {
			defer func() { <-sem }()
			itemCtx, cancel := context.WithTimeout(ctx, timeout)
			defer cancel()

			outcome := execFn(itemCtx, target.Channel, testUserID, target.Model, cfg)
			testedAt := time.Now().Unix()

			itemSuccess := outcome.RequestOK
			statusCode := outcome.StatusCode
			errorCode := outcome.ErrorCode
			errorMsg := outcome.ErrorMessage
			var answerMatched *bool

			if outcome.RequestOK {
				answerMatched = evaluateTextTestAnswer(outcome.ReplyPreview, cfg.ExpectedAnswer, cfg.MatchMode)
				if answerMatched != nil && !*answerMatched && cfg.FailOnMismatch {
					itemSuccess = false
					statusCode = 0
					errorCode = "iq_answer_mismatch"
					errorMsg = truncatePreviewText(
						fmt.Sprintf("Answer mismatch (expected %q, got %q)", cfg.ExpectedAnswer, outcome.ReplyPreview),
						maxTextTestReplyPreviewRunes,
					)
				}
			}

			item := ChannelHealthTextTestItemResult{
				ChannelId:        target.Channel.Id,
				ChannelName:      target.Channel.Name,
				ChannelType:      target.Channel.Type,
				ModelName:        target.Model,
				Success:          itemSuccess,
				AnswerMatched:    answerMatched,
				LatencyMs:        outcome.LatencyMs,
				PromptTokens:     outcome.PromptTokens,
				CompletionTokens: outcome.CompletionTokens,
				ReasoningTokens:  outcome.ReasoningTokens,
				ReasoningEffort:  cfg.ReasoningEffort,
				ReplyPreview:     outcome.ReplyPreview,
				ReasoningPreview: outcome.ReasoningPreview,
				StatusCode:       statusCode,
				ErrorCode:        errorCode,
				ErrorMessage:     errorMsg,
				TestedAt:         testedAt,
			}
			run.Items[i] = item

			if cfg.RecordToHealth && store != nil {
				store.Record(channelhealth.AttemptSample{
					ChannelId:    target.Channel.Id,
					Model:        target.Model,
					Success:      itemSuccess,
					LatencyMs:    outcome.LatencyMs,
					StatusCode:   statusCode,
					ErrorCode:    errorCode,
					ErrorType:    "scheduled_text_test",
					ErrorMessage: errorMsg,
					Timestamp:    testedAt,
				})
				if !itemSuccess {
					service.EvaluateChannelHealthAutoBanAsync(target.Channel.Id, target.Model)
				}
			}
		})
	}
	wg.Wait()

	for _, item := range run.Items {
		if item.Success {
			run.Succeeded++
		} else {
			run.Failed++
		}
		if item.AnswerMatched != nil && !*item.AnswerMatched {
			run.Mismatched++
		}
	}
	slices.SortFunc(run.Items, func(a, b ChannelHealthTextTestItemResult) int {
		if a.Success != b.Success {
			if !a.Success {
				return -1
			}
			return 1
		}
		if r := cmp.Compare(a.ChannelId, b.ChannelId); r != 0 {
			return r
		}
		return cmp.Compare(a.ModelName, b.ModelName)
	})

	run.FinishedAt = time.Now().Unix()
	run.DurationMs = max(time.Since(started).Milliseconds(), int64(1))
	return run
}

// RunChannelHealthTextTest executes one batch of text/IQ tests across matched
// enabled channels and models, guarding against concurrent overlapping runs.
func RunChannelHealthTextTest(ctx context.Context, cfg operation_setting.ChannelHealthTextTestSetting, trigger string, testUserID int) (ChannelHealthTextTestRun, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if !channelHealthTextTestRunning.CompareAndSwap(false, true) {
		return ChannelHealthTextTestRun{}, fmt.Errorf("a scheduled text test is already running")
	}
	defer channelHealthTextTestRunning.Store(false)

	if testUserID <= 0 {
		resolvedID, err := resolveChannelTestUserID(nil)
		if err != nil {
			return ChannelHealthTextTestRun{}, err
		}
		testUserID = resolvedID
	}

	channels, err := model.GetAllChannels(0, 0, true, false)
	if err != nil {
		return ChannelHealthTextTestRun{}, err
	}
	targets := resolveChannelHealthTextTestTargets(channels, cfg)
	run := runChannelHealthTextTestBatch(ctx, cfg, targets, testUserID, trigger, channelhealth.DefaultStore(), executeSingleChannelTextTest)
	recordChannelHealthTextTestRun(run)
	common.SysLog(common.LogText(
		"channel health text test (%s) finished: total=%d succeeded=%d failed=%d mismatched=%d duration=%dms",
		trigger, run.Total, run.Succeeded, run.Failed, run.Mismatched, run.DurationMs,
	))
	return run, nil
}

func buildChannelHealthTextTestPayload() (gin.H, error) {
	cfg := operation_setting.GetChannelHealthTextTestSetting()
	now := time.Now()

	channels, err := model.GetAllChannels(0, 0, true, false)
	if err != nil {
		return nil, err
	}

	channelOptions := make([]ChannelHealthTextTestChannelOption, 0, len(channels))
	modelSet := make(map[string]struct{})
	for _, ch := range channels {
		if ch == nil || ch.Id <= 0 {
			continue
		}
		models := ch.GetModels()
		cleaned := make([]string, 0, len(models))
		for _, m := range models {
			trimmed := strings.TrimSpace(m)
			if trimmed == "" {
				continue
			}
			cleaned = append(cleaned, trimmed)
			if ch.Status == common.ChannelStatusEnabled {
				modelSet[trimmed] = struct{}{}
			}
		}
		testModel := ""
		if ch.TestModel != nil {
			testModel = strings.TrimSpace(*ch.TestModel)
		}
		channelOptions = append(channelOptions, ChannelHealthTextTestChannelOption{
			ID:        ch.Id,
			Name:      ch.Name,
			Type:      ch.Type,
			Status:    ch.Status,
			TestModel: testModel,
			Models:    cleaned,
		})
	}
	availableModels := make([]string, 0, len(modelSet))
	for m := range modelSet {
		availableModels = append(availableModels, m)
	}
	slices.Sort(availableModels)

	return gin.H{
		"config":           cfg,
		"running":          channelHealthTextTestRunning.Load(),
		"next_run_at":      operation_setting.ComputeNextTextTestRunAt(cfg, now),
		"runs":             getChannelHealthTextTestRuns(),
		"available_models": availableModels,
		"channels":         channelOptions,
	}, nil
}

// GetChannelHealthTextTestConfig returns the scheduled text test policy,
// execution status, next scheduled timestamp, recent runs, and selectable
// models/channels.
func GetChannelHealthTextTestConfig(c *gin.Context) {
	data, err := buildChannelHealthTextTestPayload()
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    data,
	})
}

// UpdateChannelHealthTextTestConfig validates and persists the scheduled text
// test policy to options so it survives restarts and syncs across nodes.
func UpdateChannelHealthTextTestConfig(c *gin.Context) {
	var req operation_setting.ChannelHealthTextTestSetting
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	if err := operation_setting.ValidateChannelHealthTextTestSetting(req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
		return
	}

	prev := operation_setting.GetChannelHealthTextTestSetting()
	now := time.Now()
	nowUnix := now.Unix()
	req = operation_setting.NormalizeChannelHealthTextTestSetting(req)

	// Preserve runtime trigger tracking unless schedule parameters changed.
	req.LastTriggeredAt = prev.LastTriggeredAt
	req.OnceCompletedAt = prev.OnceCompletedAt

	if req.Enabled {
		switch req.ScheduleMode {
		case operation_setting.TextTestScheduleInterval:
			if !prev.Enabled || prev.ScheduleMode != req.ScheduleMode || prev.IntervalMinutes != req.IntervalMinutes || req.LastTriggeredAt <= 0 {
				req.LastTriggeredAt = nowUnix
			}
		case operation_setting.TextTestScheduleDaily:
			if !prev.Enabled || prev.ScheduleMode != req.ScheduleMode || prev.DailyTime != req.DailyTime || prev.TimezoneOffset != req.TimezoneOffset {
				if h, m, ok := operation_setting.ParseDailyTimeHHMM(req.DailyTime); ok {
					loc := time.FixedZone("cfg", req.TimezoneOffset*60)
					localNow := now.In(loc)
					todayTarget := time.Date(localNow.Year(), localNow.Month(), localNow.Day(), h, m, 0, 0, loc).Unix()
					if nowUnix > todayTarget {
						req.LastTriggeredAt = nowUnix
					} else {
						req.LastTriggeredAt = 0
					}
				}
			}
		case operation_setting.TextTestScheduleOnce:
			if req.RunAt != prev.RunAt || !prev.Enabled || prev.ScheduleMode != req.ScheduleMode {
				req.OnceCompletedAt = 0
			}
		}
	}

	if err := model.UpdateOptionsBulk(req.ToOptionMap()); err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, err)
		return
	}
	operation_setting.SetChannelHealthTextTestSetting(req)

	recordManageAudit(c, "channel_health.text_test_config_update", map[string]any{
		"enabled":          req.Enabled,
		"schedule_mode":    req.ScheduleMode,
		"interval_minutes": req.IntervalMinutes,
		"daily_time":       req.DailyTime,
		"run_at":           req.RunAt,
		"reasoning_effort": req.ReasoningEffort,
		"models_count":     len(req.Models),
		"channels_count":   len(req.ChannelIDs),
		"record_to_health": req.RecordToHealth,
	})

	data, err := buildChannelHealthTextTestPayload()
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    data,
	})
}

type runChannelHealthTextTestRequest struct {
	Config *operation_setting.ChannelHealthTextTestSetting `json:"config,omitempty"`
}

// RunChannelHealthTextTestNow runs a manual text/IQ test pass immediately using
// either the optional request config draft or the persisted config.
func RunChannelHealthTextTestNow(c *gin.Context) {
	var req runChannelHealthTextTestRequest
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
	}

	cfg := operation_setting.GetChannelHealthTextTestSetting()
	if req.Config != nil {
		candidate := *req.Config
		candidate.Enabled = false
		if err := operation_setting.ValidateChannelHealthTextTestSetting(candidate); err != nil {
			common.ApiErrorStatus(c, http.StatusBadRequest, err)
			return
		}
		cfg = operation_setting.NormalizeChannelHealthTextTestSetting(*req.Config)
	}

	testUserID, err := resolveChannelTestUserID(c)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, err)
		return
	}

	runCtx, cancel := context.WithTimeout(c.Request.Context(), 10*time.Minute)
	defer cancel()

	run, err := RunChannelHealthTextTest(runCtx, cfg, "manual", testUserID)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusConflict, err)
		return
	}

	recordManageAudit(c, "channel_health.text_test_run", map[string]any{
		"total":            run.Total,
		"succeeded":        run.Succeeded,
		"failed":           run.Failed,
		"mismatched":       run.Mismatched,
		"reasoning_effort": cfg.ReasoningEffort,
		"models":           len(cfg.Models),
		"channels":         len(cfg.ChannelIDs),
	})

	data, err := buildChannelHealthTextTestPayload()
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, err)
		return
	}
	data["run"] = run
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    data,
	})
}

func checkAndRunScheduledChannelHealthTextTest(now time.Time) {
	cfg := operation_setting.GetChannelHealthTextTestSetting()
	if !cfg.Enabled {
		return
	}
	if cfg.ScheduleMode == operation_setting.TextTestScheduleInterval && cfg.LastTriggeredAt <= 0 {
		cfg.LastTriggeredAt = now.Unix()
		if err := model.UpdateOptionsBulk(cfg.ToOptionMap()); err == nil {
			operation_setting.SetChannelHealthTextTestSetting(cfg)
		}
		return
	}
	if !operation_setting.ShouldTriggerTextTestNow(cfg, now) {
		return
	}
	if channelHealthTextTestRunning.Load() {
		return
	}

	updated := cfg
	updated.LastTriggeredAt = now.Unix()
	if updated.ScheduleMode == operation_setting.TextTestScheduleOnce {
		updated.OnceCompletedAt = updated.RunAt
		updated.Enabled = false
	}
	if err := model.UpdateOptionsBulk(updated.ToOptionMap()); err != nil {
		common.SysError(common.LogText("failed to persist scheduled text test trigger state: %v", err))
	} else {
		operation_setting.SetChannelHealthTextTestSetting(updated)
	}

	gopool.Go(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
		defer cancel()
		if _, err := RunChannelHealthTextTest(ctx, cfg, "scheduled", 0); err != nil {
			common.SysError(common.LogText("scheduled channel health text test failed: %v", err))
		}
	})
}

// StartChannelHealthTextTestTask launches the periodic text test scheduler on
// the master node.
func StartChannelHealthTextTestTask() {
	channelHealthTextTestTaskOnce.Do(func() {
		gopool.Go(func() {
			ticker := time.NewTicker(channelHealthTextTestPollInterval)
			defer ticker.Stop()
			for range ticker.C {
				if !common.IsMasterNode {
					continue
				}
				checkAndRunScheduledChannelHealthTextTest(time.Now())
			}
		})
	})
}
