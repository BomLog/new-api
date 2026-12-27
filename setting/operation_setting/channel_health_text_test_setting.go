package operation_setting

import (
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/relayconvert/reasoning"
	"github.com/QuantumNous/new-api/setting/config"
)

const (
	ChannelHealthTextTestSettingPrefix = "channel_health_text_test_setting"

	TextTestScheduleInterval = "interval"
	TextTestScheduleDaily    = "daily"
	TextTestScheduleOnce     = "once"

	TextTestStreamAuto      = "auto"
	TextTestStreamEnabled   = "stream"
	TextTestStreamDisabled  = "non_stream"
	TextTestMatchNone       = "none"
	TextTestMatchContains   = "contains"
	TextTestMatchExact      = "exact"
	TextTestMatchRegex      = "regex"
	DefaultTextTestPrompt   = "hi"
	DefaultTextTestMaxToks  = 1024
	DefaultTextTestInterval = 60
	DefaultTextTestDaily    = "09:00"
	DefaultTextTestConcur   = 4
	DefaultTextTestTimeout  = 60

	// Backward-compatible aliases kept for callers/tests.
	DefaultTextTestMaxTokens       = DefaultTextTestMaxToks
	DefaultTextTestIntervalMinutes = DefaultTextTestInterval
	DefaultTextTestDailyTime       = DefaultTextTestDaily
	DefaultTextTestConcurrency     = DefaultTextTestConcur
	DefaultTextTestTimeoutSeconds  = DefaultTextTestTimeout

	MaxTextTestPromptRunes     = 4000
	MaxTextTestSystemRunes     = 2000
	MaxTextTestExpectedRunes   = 1000
	MaxTextTestMaxTokens       = 65536
	MaxTextTestThinkingBudget  = 65536
	MaxTextTestIntervalMinutes = 7 * 24 * 60 // 7 days
	MaxTextTestConcurrency     = 16
	MaxTextTestTimeoutSeconds  = 300
	MinTextTestTimeoutSeconds  = 5
	MaxTextTestModels          = 50
	MaxTextTestGroups          = 100
	MaxTextTestChannels        = 100
	MaxTextTestCases           = 20
	MaxTextTestSuites          = 30
	MaxTextTestSuiteNameRunes  = 80
	MaxTextTestSuiteDescRunes  = 300
	MaxTextTestCaseTitleRunes  = 120
	DefaultTextTestCaseWeight  = 10
	MaxTextTestCaseWeight      = 100
	MinTimezoneOffsetMinutes   = -12 * 60
	MaxTimezoneOffsetMinutes   = 14 * 60
	dailyTriggerGraceSeconds   = 5 * 60
)

// ChannelHealthTextTestCase defines one question in a multi-question IQ
// evaluation suite.
type ChannelHealthTextTestCase struct {
	ID             string `json:"id"`
	Title          string `json:"title"`
	Category       string `json:"category"`
	Difficulty     string `json:"difficulty"`
	Weight         int    `json:"weight"`
	Prompt         string `json:"prompt"`
	SystemPrompt   string `json:"system_prompt,omitempty"`
	ExpectedAnswer string `json:"expected_answer,omitempty"`
	MatchMode      string `json:"match_mode"`
	Enabled        bool   `json:"enabled"`
}

// ChannelHealthTextTestSuite defines a reusable named IQ question bank.
type ChannelHealthTextTestSuite struct {
	ID          string                      `json:"id"`
	Name        string                      `json:"name"`
	Description string                      `json:"description,omitempty"`
	Cases       []ChannelHealthTextTestCase `json:"cases"`
	UpdatedAt   int64                       `json:"updated_at,omitempty"`
}

// ChannelHealthTextTestSetting configures scheduled model intelligence and text
// tests managed from the Model IQ / Channel Health console, including reasoning
// effort, thinking token budget, sampling controls, endpoint/stream overrides,
// custom multi-question IQ suites, and optional expected-answer verification.
type ChannelHealthTextTestSetting struct {
	Enabled         bool                         `json:"enabled"`
	Prompt          string                       `json:"prompt"`
	SystemPrompt    string                       `json:"system_prompt"`
	MaxTokens       int                          `json:"max_tokens"`
	ReasoningEffort string                       `json:"reasoning_effort"`
	ThinkingBudget  *int                         `json:"thinking_budget"`
	Temperature     *float64                     `json:"temperature"`
	TopP            *float64                     `json:"top_p"`
	StreamMode      string                       `json:"stream_mode"`
	EndpointType    string                       `json:"endpoint_type"`
	ExpectedAnswer  string                       `json:"expected_answer"`
	MatchMode       string                       `json:"match_mode"`
	FailOnMismatch  bool                         `json:"fail_on_mismatch"`
	ActiveSuiteID   string                       `json:"active_suite_id"`
	Suites          []ChannelHealthTextTestSuite `json:"suites"`
	Cases           []ChannelHealthTextTestCase  `json:"cases"`
	Models          []string                     `json:"models"`
	Groups          []string                     `json:"groups"`
	ChannelIDs      []int                        `json:"channel_ids"`
	ScheduleMode    string                       `json:"schedule_mode"`
	IntervalMinutes int                          `json:"interval_minutes"`
	DailyTime       string                       `json:"daily_time"`
	RunAt           int64                        `json:"run_at"`
	TimezoneOffset  int                          `json:"timezone_offset"`
	Concurrency     int                          `json:"concurrency"`
	TimeoutSeconds  int                          `json:"timeout_seconds"`
	RecordToHealth  bool                         `json:"record_to_health"`
	LastTriggeredAt int64                        `json:"last_triggered_at"`
	OnceCompletedAt int64                        `json:"once_completed_at"`
}

var (
	channelHealthTextTestMu       sync.RWMutex
	channelHealthTextTestSetting  = DefaultChannelHealthTextTestSetting()
	channelHealthTextTestSnapshot atomic.Pointer[ChannelHealthTextTestSetting]
)

func DefaultChannelHealthTextTestSetting() ChannelHealthTextTestSetting {
	_, offsetSec := time.Now().Zone()
	return ChannelHealthTextTestSetting{
		Enabled:         false,
		Prompt:          DefaultTextTestPrompt,
		SystemPrompt:    "",
		MaxTokens:       DefaultTextTestMaxToks,
		ReasoningEffort: "",
		ThinkingBudget:  nil,
		Temperature:     nil,
		TopP:            nil,
		StreamMode:      TextTestStreamAuto,
		EndpointType:    "",
		ExpectedAnswer:  "",
		MatchMode:       TextTestMatchContains,
		FailOnMismatch:  true,
		ActiveSuiteID:   "",
		Suites:          []ChannelHealthTextTestSuite{},
		Cases:           []ChannelHealthTextTestCase{},
		Models:          []string{},
		Groups:          []string{},
		ChannelIDs:      []int{},
		ScheduleMode:    TextTestScheduleInterval,
		IntervalMinutes: DefaultTextTestInterval,
		DailyTime:       DefaultTextTestDaily,
		RunAt:           0,
		TimezoneOffset:  offsetSec / 60,
		Concurrency:     DefaultTextTestConcur,
		TimeoutSeconds:  DefaultTextTestTimeout,
		RecordToHealth:  true,
		LastTriggeredAt: 0,
		OnceCompletedAt: 0,
	}
}

func init() {
	def := DefaultChannelHealthTextTestSetting()
	channelHealthTextTestSnapshot.Store(&def)
	config.GlobalConfig.Register(ChannelHealthTextTestSettingPrefix, &channelHealthTextTestSetting)
}

func cloneTextTestSetting(cfg ChannelHealthTextTestSetting) ChannelHealthTextTestSetting {
	if len(cfg.Suites) == 0 {
		cfg.Suites = []ChannelHealthTextTestSuite{}
	} else {
		clonedSuites := make([]ChannelHealthTextTestSuite, len(cfg.Suites))
		for i, s := range cfg.Suites {
			s.Cases = slices.Clone(s.Cases)
			if s.Cases == nil {
				s.Cases = []ChannelHealthTextTestCase{}
			}
			clonedSuites[i] = s
		}
		cfg.Suites = clonedSuites
	}
	cfg.Cases = slices.Clone(cfg.Cases)
	if cfg.Cases == nil {
		cfg.Cases = []ChannelHealthTextTestCase{}
	}
	cfg.Models = slices.Clone(cfg.Models)
	if cfg.Models == nil {
		cfg.Models = []string{}
	}
	cfg.Groups = slices.Clone(cfg.Groups)
	if cfg.Groups == nil {
		cfg.Groups = []string{}
	}
	cfg.ChannelIDs = slices.Clone(cfg.ChannelIDs)
	if cfg.ChannelIDs == nil {
		cfg.ChannelIDs = []int{}
	}
	if cfg.ThinkingBudget != nil {
		v := *cfg.ThinkingBudget
		cfg.ThinkingBudget = &v
	}
	if cfg.Temperature != nil {
		v := *cfg.Temperature
		cfg.Temperature = &v
	}
	if cfg.TopP != nil {
		v := *cfg.TopP
		cfg.TopP = &v
	}
	return cfg
}

func GetChannelHealthTextTestSetting() ChannelHealthTextTestSetting {
	if snap := channelHealthTextTestSnapshot.Load(); snap != nil {
		return cloneTextTestSetting(*snap)
	}
	return DefaultChannelHealthTextTestSetting()
}

func SetChannelHealthTextTestSetting(cfg ChannelHealthTextTestSetting) {
	normalized := NormalizeChannelHealthTextTestSetting(cfg)
	channelHealthTextTestMu.Lock()
	channelHealthTextTestSetting = normalized
	stored := cloneTextTestSetting(normalized)
	channelHealthTextTestSnapshot.Store(&stored)
	channelHealthTextTestMu.Unlock()
}

// RefreshChannelHealthTextTestSnapshot publishes values loaded by
// config.GlobalConfig to the lock-free atomic snapshot.
func RefreshChannelHealthTextTestSnapshot() {
	channelHealthTextTestMu.Lock()
	normalized := NormalizeChannelHealthTextTestSetting(channelHealthTextTestSetting)
	channelHealthTextTestSetting = normalized
	stored := cloneTextTestSetting(normalized)
	channelHealthTextTestSnapshot.Store(&stored)
	channelHealthTextTestMu.Unlock()
}

func ParseDailyTimeHHMM(raw string) (hour, minute int, ok bool) {
	trimmed := strings.TrimSpace(raw)
	hStr, mStr, found := strings.Cut(trimmed, ":")
	if !found || len(hStr) != 2 || len(mStr) != 2 {
		return 0, 0, false
	}
	h, errH := strconv.Atoi(hStr)
	m, errM := strconv.Atoi(mStr)
	if errH != nil || errM != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return 0, 0, false
	}
	return h, m, true
}

func isAllowedTextTestEndpoint(ep string) bool {
	switch constant.EndpointType(ep) {
	case "",
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
		constant.EndpointTypeAnthropic,
		constant.EndpointTypeGemini:
		return true
	default:
		return false
	}
}

func NormalizeChannelHealthTextTestSetting(cfg ChannelHealthTextTestSetting) ChannelHealthTextTestSetting {
	cfg.Prompt = strings.TrimSpace(cfg.Prompt)
	if cfg.Prompt == "" {
		cfg.Prompt = DefaultTextTestPrompt
	} else if runes := []rune(cfg.Prompt); len(runes) > MaxTextTestPromptRunes {
		cfg.Prompt = string(runes[:MaxTextTestPromptRunes])
	}

	cfg.SystemPrompt = strings.TrimSpace(cfg.SystemPrompt)
	if runes := []rune(cfg.SystemPrompt); len(runes) > MaxTextTestSystemRunes {
		cfg.SystemPrompt = string(runes[:MaxTextTestSystemRunes])
	}

	if cfg.MaxTokens < 1 {
		cfg.MaxTokens = DefaultTextTestMaxToks
	} else if cfg.MaxTokens > MaxTextTestMaxTokens {
		cfg.MaxTokens = MaxTextTestMaxTokens
	}

	if effort, err := reasoning.ParseEffort(cfg.ReasoningEffort); err == nil {
		cfg.ReasoningEffort = string(effort)
	} else {
		cfg.ReasoningEffort = ""
	}

	if cfg.ThinkingBudget != nil {
		v := *cfg.ThinkingBudget
		if v < 0 {
			cfg.ThinkingBudget = nil
		} else {
			clamped := min(v, MaxTextTestThinkingBudget)
			cfg.ThinkingBudget = &clamped
		}
	}

	if cfg.Temperature != nil {
		v := *cfg.Temperature
		if v < 0 {
			v = 0
		} else if v > 2 {
			v = 2
		}
		cfg.Temperature = &v
	}

	if cfg.TopP != nil {
		v := *cfg.TopP
		if v < 0 {
			v = 0
		} else if v > 1 {
			v = 1
		}
		cfg.TopP = &v
	}

	switch strings.TrimSpace(cfg.StreamMode) {
	case TextTestStreamAuto, TextTestStreamEnabled, TextTestStreamDisabled:
		cfg.StreamMode = strings.TrimSpace(cfg.StreamMode)
	default:
		cfg.StreamMode = TextTestStreamAuto
	}

	ep := strings.TrimSpace(cfg.EndpointType)
	if isAllowedTextTestEndpoint(ep) {
		cfg.EndpointType = ep
	} else {
		cfg.EndpointType = ""
	}

	cfg.ExpectedAnswer = strings.TrimSpace(cfg.ExpectedAnswer)
	if runes := []rune(cfg.ExpectedAnswer); len(runes) > MaxTextTestExpectedRunes {
		cfg.ExpectedAnswer = string(runes[:MaxTextTestExpectedRunes])
	}

	switch strings.TrimSpace(cfg.MatchMode) {
	case TextTestMatchNone, TextTestMatchContains, TextTestMatchExact, TextTestMatchRegex:
		cfg.MatchMode = strings.TrimSpace(cfg.MatchMode)
	default:
		if cfg.ExpectedAnswer != "" {
			cfg.MatchMode = TextTestMatchContains
		} else {
			cfg.MatchMode = TextTestMatchNone
		}
	}

	seenModels := make(map[string]struct{}, len(cfg.Models))
	models := make([]string, 0, len(cfg.Models))
	for _, raw := range cfg.Models {
		name := strings.TrimSpace(raw)
		if name == "" {
			continue
		}
		if _, dup := seenModels[name]; dup {
			continue
		}
		seenModels[name] = struct{}{}
		models = append(models, name)
		if len(models) >= MaxTextTestModels {
			break
		}
	}
	cfg.Models = models

	cfg.Cases = normalizeTextTestCases(cfg.Cases)
	cfg.ActiveSuiteID = strings.TrimSpace(cfg.ActiveSuiteID)
	cfg.Suites = normalizeTextTestSuites(cfg.Suites)

	seenGroups := make(map[string]struct{}, len(cfg.Groups))
	groups := make([]string, 0, len(cfg.Groups))
	for _, raw := range cfg.Groups {
		name := strings.TrimSpace(raw)
		if name == "" {
			continue
		}
		if _, dup := seenGroups[name]; dup {
			continue
		}
		seenGroups[name] = struct{}{}
		groups = append(groups, name)
		if len(groups) >= MaxTextTestGroups {
			break
		}
	}
	cfg.Groups = groups

	seenChannels := make(map[int]struct{}, len(cfg.ChannelIDs))
	channelIDs := make([]int, 0, len(cfg.ChannelIDs))
	for _, id := range cfg.ChannelIDs {
		if id <= 0 {
			continue
		}
		if _, dup := seenChannels[id]; dup {
			continue
		}
		seenChannels[id] = struct{}{}
		channelIDs = append(channelIDs, id)
		if len(channelIDs) >= MaxTextTestChannels {
			break
		}
	}
	cfg.ChannelIDs = channelIDs

	switch strings.TrimSpace(cfg.ScheduleMode) {
	case TextTestScheduleInterval, TextTestScheduleDaily, TextTestScheduleOnce:
		cfg.ScheduleMode = strings.TrimSpace(cfg.ScheduleMode)
	default:
		cfg.ScheduleMode = TextTestScheduleInterval
	}

	if cfg.IntervalMinutes < 1 {
		cfg.IntervalMinutes = DefaultTextTestInterval
	} else if cfg.IntervalMinutes > MaxTextTestIntervalMinutes {
		cfg.IntervalMinutes = MaxTextTestIntervalMinutes
	}

	if h, m, ok := ParseDailyTimeHHMM(cfg.DailyTime); ok {
		cfg.DailyTime = fmt.Sprintf("%02d:%02d", h, m)
	} else {
		cfg.DailyTime = DefaultTextTestDaily
	}

	if cfg.RunAt < 0 {
		cfg.RunAt = 0
	}
	cfg.TimezoneOffset = min(max(cfg.TimezoneOffset, MinTimezoneOffsetMinutes), MaxTimezoneOffsetMinutes)

	if cfg.Concurrency < 1 {
		cfg.Concurrency = DefaultTextTestConcur
	} else if cfg.Concurrency > MaxTextTestConcurrency {
		cfg.Concurrency = MaxTextTestConcurrency
	}

	if cfg.TimeoutSeconds < MinTextTestTimeoutSeconds {
		cfg.TimeoutSeconds = DefaultTextTestTimeout
	} else if cfg.TimeoutSeconds > MaxTextTestTimeoutSeconds {
		cfg.TimeoutSeconds = MaxTextTestTimeoutSeconds
	}

	if cfg.LastTriggeredAt < 0 {
		cfg.LastTriggeredAt = 0
	}
	if cfg.OnceCompletedAt < 0 {
		cfg.OnceCompletedAt = 0
	}
	return cfg
}

func ValidateChannelHealthTextTestSetting(cfg ChannelHealthTextTestSetting) error {
	if len([]rune(strings.TrimSpace(cfg.Prompt))) > MaxTextTestPromptRunes {
		return fmt.Errorf("test text prompt must not exceed %d characters", MaxTextTestPromptRunes)
	}
	if len([]rune(strings.TrimSpace(cfg.SystemPrompt))) > MaxTextTestSystemRunes {
		return fmt.Errorf("system prompt must not exceed %d characters", MaxTextTestSystemRunes)
	}
	if cfg.MaxTokens < 1 || cfg.MaxTokens > MaxTextTestMaxTokens {
		return fmt.Errorf("max tokens must be between 1 and %d", MaxTextTestMaxTokens)
	}
	if strings.TrimSpace(cfg.ReasoningEffort) != "" {
		if _, err := reasoning.ParseEffort(cfg.ReasoningEffort); err != nil {
			return fmt.Errorf("unsupported reasoning effort: %s", cfg.ReasoningEffort)
		}
	}
	if cfg.ThinkingBudget != nil && (*cfg.ThinkingBudget < 0 || *cfg.ThinkingBudget > MaxTextTestThinkingBudget) {
		return fmt.Errorf("thinking budget must be between 0 and %d", MaxTextTestThinkingBudget)
	}
	if cfg.Temperature != nil && (*cfg.Temperature < 0 || *cfg.Temperature > 2) {
		return fmt.Errorf("temperature must be between 0 and 2")
	}
	if cfg.TopP != nil && (*cfg.TopP < 0 || *cfg.TopP > 1) {
		return fmt.Errorf("top_p must be between 0 and 1")
	}
	switch strings.TrimSpace(cfg.StreamMode) {
	case "", TextTestStreamAuto, TextTestStreamEnabled, TextTestStreamDisabled:
	default:
		return fmt.Errorf("stream mode must be one of auto, stream, non_stream")
	}
	if !isAllowedTextTestEndpoint(strings.TrimSpace(cfg.EndpointType)) {
		return fmt.Errorf("unsupported endpoint type: %s", cfg.EndpointType)
	}
	if len([]rune(strings.TrimSpace(cfg.ExpectedAnswer))) > MaxTextTestExpectedRunes {
		return fmt.Errorf("expected answer must not exceed %d characters", MaxTextTestExpectedRunes)
	}
	matchMode := strings.TrimSpace(cfg.MatchMode)
	switch matchMode {
	case "", TextTestMatchNone, TextTestMatchContains, TextTestMatchExact, TextTestMatchRegex:
	default:
		return fmt.Errorf("match mode must be one of none, contains, exact, regex")
	}
	if matchMode == TextTestMatchRegex && strings.TrimSpace(cfg.ExpectedAnswer) != "" {
		if _, err := regexp.Compile(strings.TrimSpace(cfg.ExpectedAnswer)); err != nil {
			return fmt.Errorf("invalid expected answer regex: %w", err)
		}
	}
	if err := validateTextTestCases(cfg.Cases, "case"); err != nil {
		return err
	}
	if len(cfg.Suites) > MaxTextTestSuites {
		return fmt.Errorf("question banks must not exceed %d", MaxTextTestSuites)
	}
	for i, suite := range cfg.Suites {
		if strings.TrimSpace(suite.Name) == "" {
			return fmt.Errorf("question bank %d name is required", i+1)
		}
		if len([]rune(strings.TrimSpace(suite.Name))) > MaxTextTestSuiteNameRunes {
			return fmt.Errorf("question bank %d name must not exceed %d characters", i+1, MaxTextTestSuiteNameRunes)
		}
		if len([]rune(strings.TrimSpace(suite.Description))) > MaxTextTestSuiteDescRunes {
			return fmt.Errorf("question bank %d description must not exceed %d characters", i+1, MaxTextTestSuiteDescRunes)
		}
		if err := validateTextTestCases(suite.Cases, fmt.Sprintf("suite %d case", i+1)); err != nil {
			return err
		}
	}
	if len(cfg.Models) > MaxTextTestModels {
		return fmt.Errorf("selected models must not exceed %d", MaxTextTestModels)
	}
	if len(cfg.Groups) > MaxTextTestGroups {
		return fmt.Errorf("selected groups must not exceed %d", MaxTextTestGroups)
	}
	if len(cfg.ChannelIDs) > MaxTextTestChannels {
		return fmt.Errorf("selected channels must not exceed %d", MaxTextTestChannels)
	}
	mode := strings.TrimSpace(cfg.ScheduleMode)
	switch mode {
	case TextTestScheduleInterval:
		if cfg.IntervalMinutes < 1 || cfg.IntervalMinutes > MaxTextTestIntervalMinutes {
			return fmt.Errorf("interval minutes must be between 1 and %d", MaxTextTestIntervalMinutes)
		}
	case TextTestScheduleDaily:
		if _, _, ok := ParseDailyTimeHHMM(cfg.DailyTime); !ok {
			return fmt.Errorf("daily time must be in HH:MM format")
		}
	case TextTestScheduleOnce:
		if cfg.Enabled && cfg.RunAt <= 0 {
			return fmt.Errorf("scheduled run time is required for one-time test")
		}
	default:
		return fmt.Errorf("schedule mode must be one of interval, daily, once")
	}
	if cfg.TimezoneOffset < MinTimezoneOffsetMinutes || cfg.TimezoneOffset > MaxTimezoneOffsetMinutes {
		return fmt.Errorf("timezone offset out of range")
	}
	if cfg.Concurrency < 1 || cfg.Concurrency > MaxTextTestConcurrency {
		return fmt.Errorf("concurrency must be between 1 and %d", MaxTextTestConcurrency)
	}
	if cfg.TimeoutSeconds < MinTextTestTimeoutSeconds || cfg.TimeoutSeconds > MaxTextTestTimeoutSeconds {
		return fmt.Errorf("timeout seconds must be between %d and %d", MinTextTestTimeoutSeconds, MaxTextTestTimeoutSeconds)
	}
	return nil
}

func (cfg ChannelHealthTextTestSetting) ToOptionMap() map[string]string {
	prefix := ChannelHealthTextTestSettingPrefix + "."
	suitesJSON, _ := common.Marshal(cfg.Suites)
	casesJSON, _ := common.Marshal(cfg.Cases)
	modelsJSON, _ := common.Marshal(cfg.Models)
	groupsJSON, _ := common.Marshal(cfg.Groups)
	channelsJSON, _ := common.Marshal(cfg.ChannelIDs)
	thinkingBudgetVal := "null"
	if cfg.ThinkingBudget != nil {
		thinkingBudgetVal = strconv.Itoa(*cfg.ThinkingBudget)
	}
	temperatureVal := "null"
	if cfg.Temperature != nil {
		temperatureVal = strconv.FormatFloat(*cfg.Temperature, 'f', -1, 64)
	}
	topPVal := "null"
	if cfg.TopP != nil {
		topPVal = strconv.FormatFloat(*cfg.TopP, 'f', -1, 64)
	}
	return map[string]string{
		prefix + "enabled":           strconv.FormatBool(cfg.Enabled),
		prefix + "prompt":            cfg.Prompt,
		prefix + "system_prompt":     cfg.SystemPrompt,
		prefix + "max_tokens":        strconv.Itoa(cfg.MaxTokens),
		prefix + "reasoning_effort":  cfg.ReasoningEffort,
		prefix + "thinking_budget":   thinkingBudgetVal,
		prefix + "temperature":       temperatureVal,
		prefix + "top_p":             topPVal,
		prefix + "stream_mode":       cfg.StreamMode,
		prefix + "endpoint_type":     cfg.EndpointType,
		prefix + "expected_answer":   cfg.ExpectedAnswer,
		prefix + "match_mode":        cfg.MatchMode,
		prefix + "fail_on_mismatch":  strconv.FormatBool(cfg.FailOnMismatch),
		prefix + "active_suite_id":   cfg.ActiveSuiteID,
		prefix + "suites":            string(suitesJSON),
		prefix + "cases":             string(casesJSON),
		prefix + "models":            string(modelsJSON),
		prefix + "groups":            string(groupsJSON),
		prefix + "channel_ids":       string(channelsJSON),
		prefix + "schedule_mode":     cfg.ScheduleMode,
		prefix + "interval_minutes":  strconv.Itoa(cfg.IntervalMinutes),
		prefix + "daily_time":        cfg.DailyTime,
		prefix + "run_at":            strconv.FormatInt(cfg.RunAt, 10),
		prefix + "timezone_offset":   strconv.Itoa(cfg.TimezoneOffset),
		prefix + "concurrency":       strconv.Itoa(cfg.Concurrency),
		prefix + "timeout_seconds":   strconv.Itoa(cfg.TimeoutSeconds),
		prefix + "record_to_health":  strconv.FormatBool(cfg.RecordToHealth),
		prefix + "last_triggered_at": strconv.FormatInt(cfg.LastTriggeredAt, 10),
		prefix + "once_completed_at": strconv.FormatInt(cfg.OnceCompletedAt, 10),
	}
}

func normalizeTextTestCases(rawCases []ChannelHealthTextTestCase) []ChannelHealthTextTestCase {
	seenCaseIDs := make(map[string]struct{}, len(rawCases))
	cases := make([]ChannelHealthTextTestCase, 0, len(rawCases))
	for idx, raw := range rawCases {
		prompt := strings.TrimSpace(raw.Prompt)
		if prompt == "" {
			continue
		}
		if runes := []rune(prompt); len(runes) > MaxTextTestPromptRunes {
			prompt = string(runes[:MaxTextTestPromptRunes])
		}
		id := strings.TrimSpace(raw.ID)
		if id == "" {
			id = fmt.Sprintf("case_%d", idx+1)
		}
		if _, dup := seenCaseIDs[id]; dup {
			id = fmt.Sprintf("%s_%d", id, idx+1)
		}
		seenCaseIDs[id] = struct{}{}

		title := strings.TrimSpace(raw.Title)
		if title == "" {
			title = id
		} else if runes := []rune(title); len(runes) > MaxTextTestCaseTitleRunes {
			title = string(runes[:MaxTextTestCaseTitleRunes])
		}

		category := strings.ToLower(strings.TrimSpace(raw.Category))
		switch category {
		case "logic", "math", "code", "detail", "instruction", "needle", "custom":
		default:
			category = "custom"
		}

		difficulty := strings.ToLower(strings.TrimSpace(raw.Difficulty))
		switch difficulty {
		case "medium", "hard", "extreme":
		default:
			difficulty = "hard"
		}

		weight := raw.Weight
		if weight < 1 {
			weight = DefaultTextTestCaseWeight
		} else if weight > MaxTextTestCaseWeight {
			weight = MaxTextTestCaseWeight
		}

		sysPrompt := strings.TrimSpace(raw.SystemPrompt)
		if runes := []rune(sysPrompt); len(runes) > MaxTextTestSystemRunes {
			sysPrompt = string(runes[:MaxTextTestSystemRunes])
		}

		expected := strings.TrimSpace(raw.ExpectedAnswer)
		if runes := []rune(expected); len(runes) > MaxTextTestExpectedRunes {
			expected = string(runes[:MaxTextTestExpectedRunes])
		}

		matchMode := strings.TrimSpace(raw.MatchMode)
		switch matchMode {
		case TextTestMatchNone, TextTestMatchContains, TextTestMatchExact, TextTestMatchRegex:
		default:
			if expected != "" {
				matchMode = TextTestMatchContains
			} else {
				matchMode = TextTestMatchNone
			}
		}

		cases = append(cases, ChannelHealthTextTestCase{
			ID:             id,
			Title:          title,
			Category:       category,
			Difficulty:     difficulty,
			Weight:         weight,
			Prompt:         prompt,
			SystemPrompt:   sysPrompt,
			ExpectedAnswer: expected,
			MatchMode:      matchMode,
			Enabled:        raw.Enabled,
		})
		if len(cases) >= MaxTextTestCases {
			break
		}
	}
	return cases
}

func normalizeTextTestSuites(rawSuites []ChannelHealthTextTestSuite) []ChannelHealthTextTestSuite {
	seenIDs := make(map[string]struct{}, len(rawSuites))
	suites := make([]ChannelHealthTextTestSuite, 0, len(rawSuites))
	for idx, raw := range rawSuites {
		name := strings.TrimSpace(raw.Name)
		if name == "" {
			continue
		}
		if runes := []rune(name); len(runes) > MaxTextTestSuiteNameRunes {
			name = string(runes[:MaxTextTestSuiteNameRunes])
		}
		id := strings.TrimSpace(raw.ID)
		if id == "" {
			id = fmt.Sprintf("suite_%d", idx+1)
		}
		if _, dup := seenIDs[id]; dup {
			id = fmt.Sprintf("%s_%d", id, idx+1)
		}
		seenIDs[id] = struct{}{}

		desc := strings.TrimSpace(raw.Description)
		if runes := []rune(desc); len(runes) > MaxTextTestSuiteDescRunes {
			desc = string(runes[:MaxTextTestSuiteDescRunes])
		}
		updatedAt := max(raw.UpdatedAt, int64(0))
		suites = append(suites, ChannelHealthTextTestSuite{
			ID:          id,
			Name:        name,
			Description: desc,
			Cases:       normalizeTextTestCases(raw.Cases),
			UpdatedAt:   updatedAt,
		})
		if len(suites) >= MaxTextTestSuites {
			break
		}
	}
	return suites
}

func validateTextTestCases(cases []ChannelHealthTextTestCase, label string) error {
	if len(cases) > MaxTextTestCases {
		return fmt.Errorf("test cases must not exceed %d", MaxTextTestCases)
	}
	for i, tc := range cases {
		if len([]rune(strings.TrimSpace(tc.Title))) > MaxTextTestCaseTitleRunes {
			return fmt.Errorf("%s %d title must not exceed %d characters", label, i+1, MaxTextTestCaseTitleRunes)
		}
		if len([]rune(strings.TrimSpace(tc.Prompt))) > MaxTextTestPromptRunes {
			return fmt.Errorf("%s %d prompt must not exceed %d characters", label, i+1, MaxTextTestPromptRunes)
		}
		if len([]rune(strings.TrimSpace(tc.SystemPrompt))) > MaxTextTestSystemRunes {
			return fmt.Errorf("%s %d system prompt must not exceed %d characters", label, i+1, MaxTextTestSystemRunes)
		}
		if len([]rune(strings.TrimSpace(tc.ExpectedAnswer))) > MaxTextTestExpectedRunes {
			return fmt.Errorf("%s %d expected answer must not exceed %d characters", label, i+1, MaxTextTestExpectedRunes)
		}
		if tc.Weight < 0 || tc.Weight > MaxTextTestCaseWeight {
			return fmt.Errorf("%s %d weight must be between 1 and %d", label, i+1, MaxTextTestCaseWeight)
		}
		cm := strings.TrimSpace(tc.MatchMode)
		switch cm {
		case "", TextTestMatchNone, TextTestMatchContains, TextTestMatchExact, TextTestMatchRegex:
		default:
			return fmt.Errorf("%s %d match mode must be one of none, contains, exact, regex", label, i+1)
		}
		if cm == TextTestMatchRegex && strings.TrimSpace(tc.ExpectedAnswer) != "" {
			if _, err := regexp.Compile(strings.TrimSpace(tc.ExpectedAnswer)); err != nil {
				return fmt.Errorf("%s %d invalid expected answer regex: %w", label, i+1, err)
			}
		}
	}
	return nil
}

// EffectiveTextTestCases returns the active IQ cases to execute for cfg.
// When ActiveSuiteID matches a custom suite with enabled cases, or when Cases
// contains enabled items, those are returned; otherwise a single synthetic case
// is constructed from the legacy top-level Prompt fields.
func EffectiveTextTestCases(cfg ChannelHealthTextTestSetting) []ChannelHealthTextTestCase {
	cfg = NormalizeChannelHealthTextTestSetting(cfg)
	if cfg.ActiveSuiteID != "" {
		for _, suite := range cfg.Suites {
			if suite.ID == cfg.ActiveSuiteID {
				enabled := make([]ChannelHealthTextTestCase, 0, len(suite.Cases))
				for _, tc := range suite.Cases {
					if tc.Enabled && strings.TrimSpace(tc.Prompt) != "" {
						enabled = append(enabled, tc)
					}
				}
				if len(enabled) > 0 {
					return enabled
				}
				break
			}
		}
	}
	if len(cfg.Cases) > 0 {
		enabled := make([]ChannelHealthTextTestCase, 0, len(cfg.Cases))
		for _, tc := range cfg.Cases {
			if tc.Enabled && strings.TrimSpace(tc.Prompt) != "" {
				enabled = append(enabled, tc)
			}
		}
		if len(enabled) > 0 {
			return enabled
		}
	}
	return []ChannelHealthTextTestCase{
		{
			ID:             "default",
			Title:          "Default Prompt",
			Category:       "custom",
			Difficulty:     "hard",
			Weight:         DefaultTextTestCaseWeight,
			Prompt:         cfg.Prompt,
			SystemPrompt:   cfg.SystemPrompt,
			ExpectedAnswer: cfg.ExpectedAnswer,
			MatchMode:      cfg.MatchMode,
			Enabled:        true,
		},
	}
}

// ComputeNextTextTestRunAt computes the next scheduled Unix timestamp (seconds)
// for cfg relative to now. Returns 0 when disabled or when a one-time schedule
// has already completed.
func ComputeNextTextTestRunAt(cfg ChannelHealthTextTestSetting, now time.Time) int64 {
	cfg = NormalizeChannelHealthTextTestSetting(cfg)
	if !cfg.Enabled {
		return 0
	}
	nowUnix := now.Unix()
	switch cfg.ScheduleMode {
	case TextTestScheduleOnce:
		if cfg.RunAt <= 0 {
			return 0
		}
		if cfg.OnceCompletedAt > 0 && cfg.OnceCompletedAt >= cfg.RunAt {
			return 0
		}
		return cfg.RunAt
	case TextTestScheduleDaily:
		hour, minute, ok := ParseDailyTimeHHMM(cfg.DailyTime)
		if !ok {
			return 0
		}
		loc := time.FixedZone("cfg", cfg.TimezoneOffset*60)
		localNow := now.In(loc)
		todayTarget := time.Date(localNow.Year(), localNow.Month(), localNow.Day(), hour, minute, 0, 0, loc)
		todayUnix := todayTarget.Unix()
		if cfg.LastTriggeredAt < todayUnix && nowUnix < todayUnix+dailyTriggerGraceSeconds {
			return todayUnix
		}
		return todayTarget.AddDate(0, 0, 1).Unix()
	default: // interval
		intervalSec := int64(cfg.IntervalMinutes) * 60
		if cfg.LastTriggeredAt <= 0 {
			return nowUnix + intervalSec
		}
		next := cfg.LastTriggeredAt + intervalSec
		if next < nowUnix {
			return nowUnix
		}
		return next
	}
}

// ShouldTriggerTextTestNow returns true when the scheduled text test is due to
// fire at now.
func ShouldTriggerTextTestNow(cfg ChannelHealthTextTestSetting, now time.Time) bool {
	cfg = NormalizeChannelHealthTextTestSetting(cfg)
	if !cfg.Enabled {
		return false
	}
	nowUnix := now.Unix()
	switch cfg.ScheduleMode {
	case TextTestScheduleOnce:
		if cfg.RunAt <= 0 {
			return false
		}
		if cfg.OnceCompletedAt > 0 && cfg.OnceCompletedAt >= cfg.RunAt {
			return false
		}
		return nowUnix >= cfg.RunAt
	case TextTestScheduleDaily:
		hour, minute, ok := ParseDailyTimeHHMM(cfg.DailyTime)
		if !ok {
			return false
		}
		loc := time.FixedZone("cfg", cfg.TimezoneOffset*60)
		localNow := now.In(loc)
		todayTarget := time.Date(localNow.Year(), localNow.Month(), localNow.Day(), hour, minute, 0, 0, loc)
		todayUnix := todayTarget.Unix()
		return cfg.LastTriggeredAt < todayUnix && nowUnix >= todayUnix && nowUnix < todayUnix+dailyTriggerGraceSeconds
	default: // interval
		if cfg.LastTriggeredAt <= 0 {
			return false
		}
		return nowUnix >= cfg.LastTriggeredAt+int64(cfg.IntervalMinutes)*60
	}
}
