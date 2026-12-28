package controller

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	channelhealth "github.com/QuantumNous/new-api/pkg/channel_health"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestChannelHealthTextTestSchedulingModes(t *testing.T) {
	shanghai := time.FixedZone("UTC+8", 8*3600)

	t.Run("interval mode triggers after configured minutes", func(t *testing.T) {
		base := time.Date(2026, 12, 26, 10, 0, 0, 0, shanghai)
		cfg := operation_setting.DefaultChannelHealthTextTestSetting()
		cfg.Enabled = true
		cfg.ScheduleMode = operation_setting.TextTestScheduleInterval
		cfg.IntervalMinutes = 30
		cfg.LastTriggeredAt = base.Unix()

		assert.False(t, operation_setting.ShouldTriggerTextTestNow(cfg, base.Add(29*time.Minute)))
		assert.True(t, operation_setting.ShouldTriggerTextTestNow(cfg, base.Add(30*time.Minute)))
		assert.Equal(t, base.Add(30*time.Minute).Unix(), operation_setting.ComputeNextTextTestRunAt(cfg, base.Add(10*time.Minute)))
	})

	t.Run("daily mode honors timezone and triggers once per day", func(t *testing.T) {
		cfg := operation_setting.DefaultChannelHealthTextTestSetting()
		cfg.Enabled = true
		cfg.ScheduleMode = operation_setting.TextTestScheduleDaily
		cfg.DailyTime = "09:30"
		cfg.TimezoneOffset = 8 * 60

		before := time.Date(2026, 12, 26, 9, 29, 0, 0, shanghai)
		due := time.Date(2026, 12, 26, 9, 31, 0, 0, shanghai)
		afterGrace := time.Date(2026, 12, 26, 9, 36, 0, 0, shanghai)
		targetToday := time.Date(2026, 12, 26, 9, 30, 0, 0, shanghai)

		assert.False(t, operation_setting.ShouldTriggerTextTestNow(cfg, before))
		assert.Equal(t, targetToday.Unix(), operation_setting.ComputeNextTextTestRunAt(cfg, before))
		assert.True(t, operation_setting.ShouldTriggerTextTestNow(cfg, due))
		assert.False(t, operation_setting.ShouldTriggerTextTestNow(cfg, afterGrace))

		cfg.LastTriggeredAt = due.Unix()
		assert.False(t, operation_setting.ShouldTriggerTextTestNow(cfg, due.Add(time.Minute)))
		assert.Equal(t, targetToday.AddDate(0, 0, 1).Unix(), operation_setting.ComputeNextTextTestRunAt(cfg, due))
	})

	t.Run("once mode fires at run_at and stops after completion", func(t *testing.T) {
		target := time.Date(2026, 12, 26, 16, 0, 0, 0, shanghai)
		cfg := operation_setting.DefaultChannelHealthTextTestSetting()
		cfg.Enabled = true
		cfg.ScheduleMode = operation_setting.TextTestScheduleOnce
		cfg.RunAt = target.Unix()

		assert.False(t, operation_setting.ShouldTriggerTextTestNow(cfg, target.Add(-time.Second)))
		assert.True(t, operation_setting.ShouldTriggerTextTestNow(cfg, target))
		assert.Equal(t, target.Unix(), operation_setting.ComputeNextTextTestRunAt(cfg, target.Add(-time.Minute)))

		cfg.OnceCompletedAt = target.Unix()
		assert.False(t, operation_setting.ShouldTriggerTextTestNow(cfg, target.Add(time.Minute)))
		assert.Equal(t, int64(0), operation_setting.ComputeNextTextTestRunAt(cfg, target.Add(time.Minute)))
	})
}

func TestChannelHealthTextTestReasoningAndSamplingOptions(t *testing.T) {
	temp := 0.0
	topP := 0.9
	budget := 4096

	// OpenAI Chat with reasoning_effort + system_prompt + temperature + top_p
	chatReq, ok := buildTestRequestWithOptions("gpt-5.1", string(constant.EndpointTypeOpenAI), &model.Channel{}, false, channelTestCustomOptions{
		Prompt:          "Which is larger: 9.11 or 9.9?",
		SystemPrompt:    "Answer concisely.",
		MaxTokens:       2048,
		ReasoningEffort: "high",
		Temperature:     &temp,
		TopP:            &topP,
	}).(*dto.GeneralOpenAIRequest)
	require.True(t, ok)
	require.Len(t, chatReq.Messages, 2)
	assert.Equal(t, "system", chatReq.Messages[0].Role)
	assert.Equal(t, "Answer concisely.", chatReq.Messages[0].Content)
	require.NotNil(t, chatReq.Temperature)
	assert.Equal(t, 0.0, *chatReq.Temperature)
	require.NotNil(t, chatReq.TopP)
	assert.Equal(t, 0.9, *chatReq.TopP)

	info := &relaycommon.RelayInfo{}
	require.NoError(t, applyTestReasoningOptions(info, chatReq, channelTestCustomOptions{ReasoningEffort: "high"}))
	assert.Equal(t, "high", chatReq.ReasoningEffort)
	require.NotNil(t, info.ReasoningConversion)
	assert.Equal(t, "high", info.ReasoningConversion.Effort)
	assert.Equal(t, "enabled", info.ReasoningConversion.Mode)

	// Claude with explicit thinking_budget bumps max_tokens above budget
	claudeReq, ok := buildTestRequestWithOptions("claude-sonnet-4-5", string(constant.EndpointTypeAnthropic), &model.Channel{}, false, channelTestCustomOptions{
		Prompt:         "Solve 17 sheep puzzle",
		SystemPrompt:   "Only output a number.",
		MaxTokens:      1024,
		ThinkingBudget: &budget,
	}).(*dto.ClaudeRequest)
	require.True(t, ok)
	assert.Equal(t, "Only output a number.", claudeReq.System)
	claudeInfo := &relaycommon.RelayInfo{}
	require.NoError(t, applyTestReasoningOptions(claudeInfo, claudeReq, channelTestCustomOptions{ThinkingBudget: &budget}))
	require.NotNil(t, claudeInfo.ReasoningConversion)
	require.NotNil(t, claudeInfo.ReasoningConversion.BudgetTokens)
	assert.Equal(t, 4096, *claudeInfo.ReasoningConversion.BudgetTokens)
	require.NotNil(t, claudeReq.MaxTokens)
	assert.Greater(t, *claudeReq.MaxTokens, uint(4096))

	// OpenAI Responses with reasoning_effort + system instructions
	respReq, ok := buildTestRequestWithOptions("o3", string(constant.EndpointTypeOpenAIResponse), &model.Channel{}, false, channelTestCustomOptions{
		Prompt:          "Count r in strawberry",
		SystemPrompt:    "Return integer only.",
		ReasoningEffort: "xhigh",
	}).(*dto.OpenAIResponsesRequest)
	require.True(t, ok)
	assert.JSONEq(t, `"Return integer only."`, string(respReq.Instructions))
	respInfo := &relaycommon.RelayInfo{}
	require.NoError(t, applyTestReasoningOptions(respInfo, respReq, channelTestCustomOptions{ReasoningEffort: "xhigh"}))
	require.NotNil(t, respReq.Reasoning)
	assert.Equal(t, "xhigh", respReq.Reasoning.Effort)
}

func TestChannelHealthTextTestTargetsAndIQBatchExecution(t *testing.T) {
	defaultModel := "gpt-4o-mini"
	channels := []*model.Channel{
		{Id: 1, Name: "OpenAI Main", Group: "default,vip", Status: common.ChannelStatusEnabled, Models: "gpt-4o,gpt-4o-mini", TestModel: &defaultModel},
		{Id: 2, Name: "Claude Main", Group: "claude-pro", Status: common.ChannelStatusEnabled, Models: "claude-sonnet-4-5,gpt-4o-mini"},
		{Id: 3, Name: "Disabled Ch", Group: "vip", Status: common.ChannelStatusManuallyDisabled, Models: "gpt-4o-mini"},
	}

	defaultTargets := resolveChannelHealthTextTestTargets(channels, operation_setting.DefaultChannelHealthTextTestSetting())
	require.Len(t, defaultTargets, 2)
	assert.Equal(t, "gpt-4o-mini", defaultTargets[0].Model)
	assert.Equal(t, "claude-sonnet-4-5", defaultTargets[1].Model)

	groupOnlyCfg := operation_setting.DefaultChannelHealthTextTestSetting()
	groupOnlyCfg.Groups = []string{"claude-pro"}
	groupOnlyTargets := resolveChannelHealthTextTestTargets(channels, groupOnlyCfg)
	require.Len(t, groupOnlyTargets, 1)
	assert.Equal(t, 2, groupOnlyTargets[0].Channel.Id)

	cfg := operation_setting.DefaultChannelHealthTextTestSetting()
	cfg.Prompt = "Which is larger: 9.11 or 9.9?"
	cfg.ReasoningEffort = "high"
	cfg.ExpectedAnswer = "9.9"
	cfg.MatchMode = operation_setting.TextTestMatchContains
	cfg.FailOnMismatch = true
	cfg.Models = []string{"gpt-4o-mini", "claude-sonnet-4-5"}
	cfg.Groups = []string{"vip", "claude-pro"}
	cfg.RecordToHealth = true
	targets := resolveChannelHealthTextTestTargets(channels, cfg)
	require.Len(t, targets, 3)

	store := channelhealth.NewStore(time.Now)
	oldLogDB := model.LOG_DB
	model.LOG_DB = nil
	t.Cleanup(func() { model.LOG_DB = oldLogDB })

	run := runChannelHealthTextTestBatch(
		context.Background(),
		cfg,
		targets,
		1,
		"manual",
		store,
		func(_ context.Context, ch *model.Channel, _ int, modelName string, gotCfg operation_setting.ChannelHealthTextTestSetting) singleChannelTextTestOutcome {
			assert.Equal(t, "high", gotCfg.ReasoningEffort)
			if ch.Id == 2 && modelName == "claude-sonnet-4-5" {
				// Simulate a downgraded model answering wrongly despite HTTP 200.
				return singleChannelTextTestOutcome{
					LatencyMs:        420,
					ReplyPreview:     "9.11",
					ReasoningPreview: "11 > 9 so 9.11",
					PromptTokens:     24,
					CompletionTokens: 32,
					ReasoningTokens:  18,
					StatusCode:       http.StatusOK,
					RequestOK:        true,
				}
			}
			return singleChannelTextTestOutcome{
				LatencyMs:        180,
				ReplyPreview:     "9.9",
				ReasoningPreview: "0.9 > 0.11",
				PromptTokens:     24,
				CompletionTokens: 48,
				ReasoningTokens:  30,
				StatusCode:       http.StatusOK,
				RequestOK:        true,
			}
		},
	)

	assert.Equal(t, 3, run.Total)
	assert.Equal(t, 2, run.Succeeded)
	assert.Equal(t, 1, run.Failed)
	assert.Equal(t, 1, run.Mismatched)
	assert.Equal(t, "high", run.ReasoningEffort)
	require.Len(t, run.Items, 3)

	// IQ answer mismatch sorts first, carries error_code = iq_answer_mismatch, reasoning preview & channel groups.
	assert.False(t, run.Items[0].Success)
	require.NotNil(t, run.Items[0].AnswerMatched)
	assert.False(t, *run.Items[0].AnswerMatched)
	assert.Equal(t, "iq_answer_mismatch", run.Items[0].ErrorCode)
	assert.Equal(t, "11 > 9 so 9.11", run.Items[0].ReasoningPreview)
	assert.Equal(t, 18, run.Items[0].ReasoningTokens)
	assert.Equal(t, []string{"claude-pro"}, run.Items[0].ChannelGroups)
	assert.Equal(t, []string{"default", "vip"}, run.Items[1].ChannelGroups)

	// Health store recorded the IQ failure under channel 2.
	report := store.QueryChannelHealth(context.Background(), channels[1], channelhealth.Window1h, common.RoleRootUser)
	assert.Equal(t, int64(2), report.TotalRequests)
	assert.Equal(t, int64(1), report.SuccessCount)
	assert.Equal(t, int64(1), report.ErrorCount)
	require.Len(t, report.ErrorCodes, 1)
	assert.Equal(t, "iq_answer_mismatch", report.ErrorCodes[0].ErrorCode)
}

func TestExtractTestResponsePreviewsAndAnswerMatch(t *testing.T) {
	// OpenAI with reasoning_content
	reply, reason := extractTestResponsePreviews([]byte(`{"choices":[{"message":{"reasoning_content":"step 1","content":"9.9"}}]}`), false)
	assert.Equal(t, "9.9", reply)
	assert.Equal(t, "step 1", reason)

	// Claude with thinking + text blocks
	reply, reason = extractTestResponsePreviews([]byte(`{"content":[{"type":"thinking","thinking":"let me think"},{"type":"text","text":"6"}]}`), false)
	assert.Equal(t, "6", reply)
	assert.Equal(t, "let me think", reason)

	// Gemini with thought part + answer part
	reply, reason = extractTestResponsePreviews([]byte(`{"candidates":[{"content":{"parts":[{"text":"checking r count","thought":true},{"text":"6"}]}}]}`), false)
	assert.Equal(t, "6", reply)
	assert.Equal(t, "checking r count", reason)

	// SSE stream with delta.reasoning_content + delta.content
	sse := "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"think \"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"150\"}}]}\n\ndata: [DONE]\n"
	reply, reason = extractTestResponsePreviews([]byte(sse), true)
	assert.Equal(t, "150", reply)
	assert.Equal(t, "think", reason)

	// Answer match modes
	assert.Nil(t, evaluateTextTestAnswer("anything", "", operation_setting.TextTestMatchContains))
	assert.Equal(t, lo.ToPtr(true), evaluateTextTestAnswer("The answer is 150 km.", "150|150公里", operation_setting.TextTestMatchContains))
	assert.Equal(t, lo.ToPtr(true), evaluateTextTestAnswer(" 4 4 1 ", "4 4 1", operation_setting.TextTestMatchExact))
	assert.Equal(t, lo.ToPtr(false), evaluateTextTestAnswer("9.11", "9.9", operation_setting.TextTestMatchContains))
	assert.Equal(t, lo.ToPtr(true), evaluateTextTestAnswer("Total: 6", `\b6\b`, operation_setting.TextTestMatchRegex))
}

func TestChannelHealthTextTestMultiCaseSuiteScoringAndDegradeFlag(t *testing.T) {
	channels := []*model.Channel{
		{Id: 1, Name: "Flagship", Group: "vip", Status: common.ChannelStatusEnabled, Models: "gpt-5"},
		{Id: 2, Name: "Suspect", Group: "cheap", Status: common.ChannelStatusEnabled, Models: "gpt-5"},
	}

	cfg := operation_setting.DefaultChannelHealthTextTestSetting()
	cfg.Models = []string{"gpt-5"}
	cfg.FailOnMismatch = true
	cfg.RecordToHealth = false
	cfg.Cases = []operation_setting.ChannelHealthTextTestCase{
		{
			ID:             "math_mod",
			Title:          "Modular Arithmetic",
			Category:       "math",
			Difficulty:     "extreme",
			Weight:         20,
			Prompt:         "7^2025 mod 13",
			ExpectedAnswer: "8",
			MatchMode:      operation_setting.TextTestMatchExact,
			Enabled:        true,
		},
		{
			ID:             "code_trace",
			Title:          "Python Closure",
			Category:       "code",
			Difficulty:     "hard",
			Weight:         10,
			Prompt:         "trace python",
			ExpectedAnswer: "4 2 6",
			MatchMode:      operation_setting.TextTestMatchContains,
			Enabled:        true,
		},
		{
			ID:             "disabled_q",
			Title:          "Disabled Question",
			Category:       "logic",
			Difficulty:     "medium",
			Weight:         10,
			Prompt:         "ignored",
			ExpectedAnswer: "x",
			MatchMode:      operation_setting.TextTestMatchExact,
			Enabled:        false,
		},
	}

	targets := resolveChannelHealthTextTestTargets(channels, cfg)
	require.Len(t, targets, 2)

	run := runChannelHealthTextTestBatch(
		context.Background(),
		cfg,
		targets,
		1,
		"manual",
		nil,
		func(_ context.Context, ch *model.Channel, _ int, _ string, caseCfg operation_setting.ChannelHealthTextTestSetting) singleChannelTextTestOutcome {
			// Channel 1 ("vip") aces both cases; Channel 2 ("cheap") fails the 20-weight math case
			// so its weighted score is 10/30 = 33.3% (trailing vip by 66.7 pts -> SuspectedDegrade=true).
			if ch.Id == 2 && caseCfg.ExpectedAnswer == "8" {
				return singleChannelTextTestOutcome{
					LatencyMs:        250,
					ReplyPreview:     "7",
					ReasoningPreview: "guessing 7",
					ReasoningTokens:  12,
					StatusCode:       http.StatusOK,
					RequestOK:        true,
				}
			}
			return singleChannelTextTestOutcome{
				LatencyMs:        150,
				ReplyPreview:     caseCfg.ExpectedAnswer,
				ReasoningPreview: "verified step-by-step",
				ReasoningTokens:  80,
				StatusCode:       http.StatusOK,
				RequestOK:        true,
			}
		},
	)

	assert.Equal(t, 2, run.CaseCount)
	assert.Equal(t, 4, run.Total)
	assert.Equal(t, 3, run.Succeeded)
	assert.Equal(t, 1, run.Failed)
	assert.Equal(t, 1, run.Mismatched)
	assert.Equal(t, 1, run.SuspectedDegrades)
	require.Len(t, run.Scoreboard, 2)

	// Leaderboard sorted by Score DESC: vip (100) before cheap (33.3)
	assert.Equal(t, 1, run.Scoreboard[0].ChannelId)
	assert.Equal(t, []string{"vip"}, run.Scoreboard[0].ChannelGroups)
	assert.InDelta(t, 100.0, run.Scoreboard[0].Score, 0.1)
	assert.False(t, run.Scoreboard[0].SuspectedDegrade)
	assert.Equal(t, 80, run.Scoreboard[0].AvgReasoningToks)

	assert.Equal(t, 2, run.Scoreboard[1].ChannelId)
	assert.Equal(t, []string{"cheap"}, run.Scoreboard[1].ChannelGroups)
	assert.InDelta(t, 33.3, run.Scoreboard[1].Score, 0.1)
	assert.True(t, run.Scoreboard[1].SuspectedDegrade)
	assert.InDelta(t, 0.0, run.Scoreboard[1].CategoryScores["math"], 0.1)
	assert.InDelta(t, 100.0, run.Scoreboard[1].CategoryScores["code"], 0.1)
}

func TestChannelHealthTextTestSuitesNormalizationAndEffectiveCases(t *testing.T) {
	cfg := operation_setting.DefaultChannelHealthTextTestSetting()
	cfg.ActiveSuiteID = "bank_coding"
	cfg.Suites = []operation_setting.ChannelHealthTextTestSuite{
		{
			ID:          "bank_coding",
			Name:        "Coding Bank",
			Description: "Detects code execution downgrades",
			Cases: []operation_setting.ChannelHealthTextTestCase{
				{
					ID:             "py_closure",
					Title:          "Python Closure",
					Category:       "code",
					Difficulty:     "hard",
					Weight:         20,
					Prompt:         "Evaluate closure",
					ExpectedAnswer: "4 2 6",
					MatchMode:      operation_setting.TextTestMatchExact,
					Enabled:        true,
				},
			},
		},
		{
			ID:   "bank_math",
			Name: "Math Bank",
			Cases: []operation_setting.ChannelHealthTextTestCase{
				{
					ID:             "mod_pow",
					Title:          "Modular Power",
					Category:       "math",
					Difficulty:     "extreme",
					Weight:         25,
					Prompt:         "7^2025 mod 13",
					ExpectedAnswer: "8",
					MatchMode:      operation_setting.TextTestMatchExact,
					Enabled:        true,
				},
			},
		},
	}

	require.NoError(t, operation_setting.ValidateChannelHealthTextTestSetting(cfg))

	// ActiveSuiteID resolves effective cases directly from the matching custom suite.
	active := operation_setting.EffectiveTextTestCases(cfg)
	require.Len(t, active, 1)
	assert.Equal(t, "py_closure", active[0].ID)

	// Switching ActiveSuiteID resolves cases from the other custom suite.
	cfg.ActiveSuiteID = "bank_math"
	active = operation_setting.EffectiveTextTestCases(cfg)
	require.Len(t, active, 1)
	assert.Equal(t, "mod_pow", active[0].ID)

	// Option serialization includes both active_suite_id and suites JSON.
	opts := cfg.ToOptionMap()
	assert.Equal(t, "bank_math", opts[operation_setting.ChannelHealthTextTestSettingPrefix+".active_suite_id"])
	assert.Contains(t, opts[operation_setting.ChannelHealthTextTestSettingPrefix+".suites"], "Coding Bank")

	// Validation rejects invalid regex inside nested custom suites.
	bad := cfg
	bad.Suites = []operation_setting.ChannelHealthTextTestSuite{
		{
			ID:   "bad_regex_bank",
			Name: "Bad Regex Bank",
			Cases: []operation_setting.ChannelHealthTextTestCase{
				{
					ID:             "bad",
					Title:          "Broken Regex",
					Prompt:         "test",
					ExpectedAnswer: "[unclosed",
					MatchMode:      operation_setting.TextTestMatchRegex,
					Enabled:        true,
				},
			},
		},
	}
	assert.Error(t, operation_setting.ValidateChannelHealthTextTestSetting(bad))
}

func TestPublicGroupHealthSummaryDefaultsNoTrafficToSuccess(t *testing.T) {
	db := setupModelSpecsTestDB(t)
	resetPublicGroupHealthCache()
	t.Cleanup(resetPublicGroupHealthCache)

	prevUsable := setting.UserUsableGroups2JSONString()
	prevRatios := ratio_setting.GroupRatio2JSONString()
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = map[string]string{}
	}
	prevHeaderNav, hadHeaderNav := common.OptionMap["HeaderNavModules"]
	delete(common.OptionMap, "HeaderNavModules")
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		_ = setting.UpdateUserUsableGroupsByJSONString(prevUsable)
		_ = ratio_setting.UpdateGroupRatioByJSONString(prevRatios)
		common.OptionMapRWMutex.Lock()
		if hadHeaderNav {
			common.OptionMap["HeaderNavModules"] = prevHeaderNav
		} else {
			delete(common.OptionMap, "HeaderNavModules")
		}
		common.OptionMapRWMutex.Unlock()
	})

	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default group","idle-empty":"Idle Empty Pool","vip":"VIP Pool"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1.5,"private-enterprise":2,"auto":1}`))

	// Seed enabled channels across public + private groups, plus a disabled channel.
	chVIP := model.Channel{Name: "Secret VIP Upstream", Type: 1, Key: "sk-secret-vip", Group: "vip", Status: common.ChannelStatusEnabled, Models: "gpt-4o"}
	chDefault := model.Channel{Name: "Secret Default Upstream", Type: 1, Key: "sk-secret-def", Group: "default", Status: common.ChannelStatusEnabled, Models: "gpt-4o"}
	chPrivate := model.Channel{Name: "Internal Private Upstream", Type: 1, Key: "sk-secret-priv", Group: "internal-only-group", Status: common.ChannelStatusEnabled, Models: "gpt-4o"}
	chDisabled := model.Channel{Name: "Disabled Upstream", Type: 1, Key: "sk-secret-off", Group: "disabled-only", Status: common.ChannelStatusManuallyDisabled, Models: "gpt-4o"}
	require.NoError(t, db.Create(&chVIP).Error)
	require.NoError(t, db.Create(&chDefault).Error)
	require.NoError(t, db.Create(&chPrivate).Error)
	require.NoError(t, db.Create(&chDisabled).Error)

	// Record recent attempts in the default health store:
	// - vip: 9/10 success (90%, degraded)
	// - default: 5/10 success (50%, unhealthy)
	// - idle-empty: 0 requests -> must default to healthy / 100%
	now := time.Now().Unix()
	store := channelhealth.DefaultStore()
	for i := range 10 {
		store.Record(channelhealth.AttemptSample{
			ChannelId: chVIP.Id,
			Model:     "gpt-4o",
			Success:   i < 9,
			LatencyMs: 300,
			Timestamp: now - 30,
		})
		store.Record(channelhealth.AttemptSample{
			ChannelId: chDefault.Id,
			Model:     "gpt-4o",
			Success:   i < 5,
			LatencyMs: 600,
			Timestamp: now - 30,
		})
	}

	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/api/channel/health/groups", middleware.HeaderNavModuleAuth("status"), GetPublicGroupHealthSummary)

	req := httptest.NewRequest(http.MethodGet, "/api/channel/health/groups?window=1h", nil)
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, "*", rec.Header().Get("Access-Control-Allow-Origin"))

	// Must never leak internal channel names, keys, private/non-usable groups,
	// raw request counts, or channel sizing metadata.
	rawBody := rec.Body.String()
	for _, forbidden := range []string{
		"Secret VIP Upstream",
		"sk-secret",
		"disabled-only",
		"internal-only-group",
		"private-enterprise",
		`"group":"auto"`,
		`"channel_count"`,
		`"total_requests"`,
		`"success_count"`,
		`"error_count"`,
		`"overall_total_requests"`,
		`"overall_success_count"`,
		`"overall_error_count"`,
		`"has_traffic"`,
		`"default_no_traffic_as_success"`,
	} {
		assert.NotContains(t, rawBody, forbidden)
	}

	var resp struct {
		Success bool                             `json:"success"`
		Data    PublicGroupHealthSummaryResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
	require.True(t, resp.Success)

	byGroup := make(map[string]PublicGroupHealthItem, len(resp.Data.Groups))
	for _, item := range resp.Data.Groups {
		byGroup[item.Group] = item
	}

	require.Len(t, byGroup, 3)
	require.Contains(t, byGroup, "vip")
	assert.Equal(t, channelhealth.StatusDegraded, byGroup["vip"].Status)
	assert.InDelta(t, 0.9, byGroup["vip"].SuccessRate, 0.001)
	assert.InDelta(t, 90.0, byGroup["vip"].SuccessRatePercent, 0.01)

	require.Contains(t, byGroup, "default")
	assert.Equal(t, channelhealth.StatusUnhealthy, byGroup["default"].Status)
	assert.InDelta(t, 50.0, byGroup["default"].SuccessRatePercent, 0.01)

	require.Contains(t, byGroup, "idle-empty")
	assert.Equal(t, channelhealth.StatusHealthy, byGroup["idle-empty"].Status)
	assert.Equal(t, 1.0, byGroup["idle-empty"].SuccessRate)
	assert.Equal(t, 100.0, byGroup["idle-empty"].SuccessRatePercent)
	require.NotEmpty(t, byGroup["idle-empty"].Timeline)
	for _, pt := range byGroup["idle-empty"].Timeline {
		assert.Equal(t, channelhealth.StatusHealthy, pt.Status)
		assert.Equal(t, 100.0, pt.SuccessRatePercent)
	}
	assert.NotEmpty(t, resp.Data.OverallTimeline)

	// Verify explicit ?group= filter works cleanly from cache.
	reqFiltered := httptest.NewRequest(http.MethodGet, "/api/channel/health/groups?window=1h&group=idle-empty", nil)
	recFiltered := httptest.NewRecorder()
	r.ServeHTTP(recFiltered, reqFiltered)
	require.Equal(t, http.StatusOK, recFiltered.Code)
	var filteredResp struct {
		Success bool                             `json:"success"`
		Data    PublicGroupHealthSummaryResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recFiltered.Body.Bytes(), &filteredResp))
	require.Len(t, filteredResp.Data.Groups, 1)
	assert.Equal(t, "idle-empty", filteredResp.Data.Groups[0].Group)
	assert.Equal(t, 100.0, filteredResp.Data.Groups[0].SuccessRatePercent)
	assert.Equal(t, channelhealth.StatusHealthy, filteredResp.Data.OverallStatus)
	assert.Equal(t, 100.0, filteredResp.Data.OverallSuccessRatePercent)

	// Verify ?group= parameter length, count, and public-group whitelist reject abusive/cache-busting inputs.
	tooMany := make([]string, maxPublicHealthGroupFilterCount+1)
	for i := range tooMany {
		tooMany[i] = fmt.Sprintf("g%d", i)
	}
	reqTooMany := httptest.NewRequest(http.MethodGet, "/api/channel/health/groups?window=1h&group="+strings.Join(tooMany, ","), nil)
	recTooMany := httptest.NewRecorder()
	r.ServeHTTP(recTooMany, reqTooMany)
	assert.Equal(t, http.StatusBadRequest, recTooMany.Code)

	reqTooLong := httptest.NewRequest(http.MethodGet, "/api/channel/health/groups?window=1h&group="+strings.Repeat("a", maxPublicHealthGroupFilterBytes+1), nil)
	recTooLong := httptest.NewRecorder()
	r.ServeHTTP(recTooLong, reqTooLong)
	assert.Equal(t, http.StatusBadRequest, recTooLong.Code)

	reqUnknownGroup := httptest.NewRequest(http.MethodGet, "/api/channel/health/groups?window=1h&group=random-cache-buster", nil)
	recUnknownGroup := httptest.NewRecorder()
	r.ServeHTTP(recUnknownGroup, reqUnknownGroup)
	assert.Equal(t, http.StatusBadRequest, recUnknownGroup.Code)

	// Verify Cache-Control, ETag, and 304 Not Modified on default pre-encoded fast path.
	assert.Equal(t, "public, max-age=10, s-maxage=15, stale-while-revalidate=30", rec.Header().Get("Cache-Control"))
	etag := rec.Header().Get("ETag")
	require.NotEmpty(t, etag)

	req304 := httptest.NewRequest(http.MethodGet, "/api/channel/health/groups?window=1h", nil)
	req304.Header.Set("If-None-Match", etag)
	rec304 := httptest.NewRecorder()
	r.ServeHTTP(rec304, req304)
	assert.Equal(t, http.StatusNotModified, rec304.Code)
	assert.Empty(t, rec304.Body.Bytes())

	// Verify 7d window serves longer CDN Cache-Control and withstands concurrent bursts cleanly.
	req7d := httptest.NewRequest(http.MethodGet, "/api/channel/health/groups?window=7d", nil)
	rec7d := httptest.NewRecorder()
	r.ServeHTTP(rec7d, req7d)
	require.Equal(t, http.StatusOK, rec7d.Code)
	assert.Equal(t, "public, max-age=60, s-maxage=120, stale-while-revalidate=180", rec7d.Header().Get("Cache-Control"))
	etag7d := rec7d.Header().Get("ETag")
	require.NotEmpty(t, etag7d)

	var burstWG sync.WaitGroup
	for range 32 {
		burstWG.Go(func() {
			recBurst := httptest.NewRecorder()
			r.ServeHTTP(recBurst, httptest.NewRequest(http.MethodGet, "/api/channel/health/groups?window=7d", nil))
			assert.Equal(t, http.StatusOK, recBurst.Code)
			assert.Equal(t, etag7d, recBurst.Header().Get("ETag"))
		})
	}
	burstWG.Wait()

	// Verify arbitrary tz_offset parameters collapse to fixed window keys to prevent cache fragmentation.
	k1, _ := resolvePublicHealthCacheKey(channelhealth.ResolveWindow("24h"), "480")
	k2, _ := resolvePublicHealthCacheKey(channelhealth.ResolveWindow("24h"), "-300")
	assert.Equal(t, "24h", k1)
	assert.Equal(t, k1, k2)
	kt1, _ := resolvePublicHealthCacheKey(channelhealth.ResolveWindow("today"), "487")
	kt2, _ := resolvePublicHealthCacheKey(channelhealth.ResolveWindow("today"), "-480")
	assert.Equal(t, "today", kt1)
	assert.Equal(t, kt1, kt2)

	// Verify HeaderNavModules status toggle blocks disabled / login-required access and uses private no-store.
	assert.Equal(t, "private, no-store", publicGroupHealthCacheControl(channelhealth.Window7d, false))
	common.OptionMapRWMutex.Lock()
	common.OptionMap["HeaderNavModules"] = `{"status":{"enabled":false,"requireAuth":false}}`
	common.OptionMapRWMutex.Unlock()
	recDisabled := httptest.NewRecorder()
	r.ServeHTTP(recDisabled, httptest.NewRequest(http.MethodGet, "/api/channel/health/groups?window=1h", nil))
	assert.Equal(t, http.StatusForbidden, recDisabled.Code)

	common.OptionMapRWMutex.Lock()
	common.OptionMap["HeaderNavModules"] = `{"status":{"enabled":true,"requireAuth":true}}`
	common.OptionMapRWMutex.Unlock()
	recRequireAuth := httptest.NewRecorder()
	r.ServeHTTP(recRequireAuth, httptest.NewRequest(http.MethodGet, "/api/channel/health/groups?window=1h", nil))
	assert.Equal(t, http.StatusUnauthorized, recRequireAuth.Code)
	assert.Empty(t, recRequireAuth.Header().Get("Access-Control-Allow-Origin"))
}

func TestRunChannelHealthTextTestRejectsOversizedBatch(t *testing.T) {
	db := setupModelSpecsTestDB(t)
	for i := range 25 {
		ch := model.Channel{
			Name:   fmt.Sprintf("Batch Channel %d", i+1),
			Type:   1,
			Key:    "sk-test",
			Group:  "default",
			Status: common.ChannelStatusEnabled,
			Models: "gpt-4o",
		}
		require.NoError(t, db.Create(&ch).Error)
	}

	cfg := operation_setting.DefaultChannelHealthTextTestSetting()
	cfg.Models = []string{"gpt-4o"}
	cfg.Cases = make([]operation_setting.ChannelHealthTextTestCase, 10)
	for i := range cfg.Cases {
		cfg.Cases[i] = operation_setting.ChannelHealthTextTestCase{
			ID:        fmt.Sprintf("c%d", i+1),
			Title:     fmt.Sprintf("Case %d", i+1),
			Category:  "logic",
			Weight:    10,
			Prompt:    fmt.Sprintf("Question %d", i+1),
			MatchMode: operation_setting.TextTestMatchNone,
			Enabled:   true,
		}
	}

	// 25 channels * 10 cases = 250 > maxChannelHealthTextTestJobs (200)
	_, err := RunChannelHealthTextTest(context.Background(), cfg, "manual", 1)
	require.Error(t, err)
	assert.ErrorIs(t, err, errTextTestBatchTooLarge)
}

func TestChannelHealthEndToEndDatabaseMatrix(t *testing.T) {
	type dbTarget struct {
		name   string
		dsn    string
		logDSN string
	}
	sqliteFile := filepath.Join(t.TempDir(), "channel_health_matrix.db")
	targets := []dbTarget{
		{name: "sqlite_wal"},
	}
	mysqlDSN := strings.TrimSpace(os.Getenv("CHANNEL_HEALTH_TEST_MYSQL_DSN"))
	pgDSN := strings.TrimSpace(os.Getenv("CHANNEL_HEALTH_TEST_POSTGRES_DSN"))
	if mysqlDSN != "" {
		targets = append(targets, dbTarget{name: "mysql", dsn: mysqlDSN})
	}
	if pgDSN != "" {
		targets = append(targets, dbTarget{name: "postgres", dsn: pgDSN})
	}
	if pgDSN != "" && mysqlDSN != "" {
		targets = append(targets, dbTarget{
			name:   "separate_log_db_postgres_main_mysql_log",
			dsn:    pgDSN,
			logDSN: mysqlDSN,
		})
	}

	for _, target := range targets {
		t.Run(target.name, func(t *testing.T) {
			prevDB, prevLogDB := model.DB, model.LOG_DB
			prevMain, prevLog := common.MainDatabaseType(), common.LogDatabaseType()
			prevMaster, prevSQLite := common.IsMasterNode, common.SQLitePath
			prevRedis, prevMem := common.RedisEnabled, common.MemoryCacheEnabled
			prevOptions := common.OptionMap
			prevUsable := setting.UserUsableGroups2JSONString()
			prevDSN, hadDSN := os.LookupEnv("SQL_DSN")
			prevLogDSN, hadLogDSN := os.LookupEnv("LOG_SQL_DSN")
			prevSkip64, hadSkip64 := os.LookupEnv("SKIP_64BIT_QUOTA_SCHEMA_CHECK")

			t.Cleanup(func() {
				resetPublicGroupHealthCache()
				if model.LOG_DB != nil && model.LOG_DB != prevLogDB && model.LOG_DB != model.DB {
					if sqlDB, err := model.LOG_DB.DB(); err == nil {
						_ = sqlDB.Close()
					}
				}
				if model.DB != nil && model.DB != prevDB {
					if sqlDB, err := model.DB.DB(); err == nil {
						_ = sqlDB.Close()
					}
				}
				model.DB, model.LOG_DB = prevDB, prevLogDB
				common.SetDatabaseTypes(prevMain, prevLog)
				common.IsMasterNode = prevMaster
				common.SQLitePath = prevSQLite
				common.RedisEnabled, common.MemoryCacheEnabled = prevRedis, prevMem
				common.OptionMap = prevOptions
				_ = setting.UpdateUserUsableGroupsByJSONString(prevUsable)
				if hadDSN {
					_ = os.Setenv("SQL_DSN", prevDSN)
				} else {
					_ = os.Unsetenv("SQL_DSN")
				}
				if hadLogDSN {
					_ = os.Setenv("LOG_SQL_DSN", prevLogDSN)
				} else {
					_ = os.Unsetenv("LOG_SQL_DSN")
				}
				if hadSkip64 {
					_ = os.Setenv("SKIP_64BIT_QUOTA_SCHEMA_CHECK", prevSkip64)
				} else {
					_ = os.Unsetenv("SKIP_64BIT_QUOTA_SCHEMA_CHECK")
				}
			})

			common.IsMasterNode = true
			common.RedisEnabled, common.MemoryCacheEnabled = false, false
			common.OptionMap = map[string]string{}
			_ = os.Setenv("SKIP_64BIT_QUOTA_SCHEMA_CHECK", "true")
			if target.dsn == "" {
				_ = os.Unsetenv("SQL_DSN")
				common.SQLitePath = sqliteFile + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)"
			} else {
				_ = os.Setenv("SQL_DSN", target.dsn)
			}
			if target.logDSN == "" {
				_ = os.Unsetenv("LOG_SQL_DSN")
			} else {
				_ = os.Setenv("LOG_SQL_DSN", target.logDSN)
			}

			// 1. Initialize & run full migration twice to verify schema idempotency.
			require.NoError(t, model.InitDB())
			require.NoError(t, model.InitLogDB())
			require.NoError(t, model.DB.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.Log{}, &model.Option{}))
			if model.LOG_DB != model.DB {
				require.NoError(t, model.LOG_DB.AutoMigrate(&model.Log{}))
			}

			var dbVersion string
			switch common.MainDatabaseType() {
			case common.DatabaseTypeSQLite:
				require.NoError(t, model.DB.Raw("SELECT sqlite_version()").Scan(&dbVersion).Error)
			default:
				require.NoError(t, model.DB.Raw("SELECT version()").Scan(&dbVersion).Error)
			}
			t.Logf("main_db=%s version=%s log_db=%s", common.MainDatabaseType(), dbVersion, common.LogDatabaseType())

			// Clean tables in isolated test DB before seeding.
			require.NoError(t, model.LOG_DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&model.Log{}).Error)
			require.NoError(t, model.DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&model.Ability{}).Error)
			require.NoError(t, model.DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&model.Channel{}).Error)

			require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default Pool","vip":"VIP Pool"}`))

			// 2. Create channel with reserved-word `group` column + abilities.
			ch := model.Channel{
				Name:   "Matrix Upstream",
				Type:   1,
				Key:    "sk-matrix",
				Group:  "default,vip",
				Status: common.ChannelStatusEnabled,
				Models: "gpt-4o,claude-sonnet-4-5",
			}
			require.NoError(t, model.DB.Create(&ch).Error)
			require.NoError(t, ch.AddAbilities(nil))

			// 3. Seed historical consume logs across 60s, 300s, and 3600s ranges + >2000 error logs.
			processStart := time.Now().UTC().Truncate(time.Hour)
			logs := make([]model.Log, 0, 2110)
			// 30m ago (60s bucket range): 4 consume logs, use_time = 2s each
			for i := range 4 {
				logs = append(logs, model.Log{
					UserId:    1,
					ChannelId: ch.Id,
					Type:      model.LogTypeConsume,
					ModelName: "gpt-4o",
					UseTime:   2,
					Group:     "default",
					CreatedAt: processStart.Add(-30*time.Minute + time.Duration(i)*time.Second).Unix(),
					RequestId: fmt.Sprintf("m-60s-%d", i),
				})
			}
			// 10h ago (300s bucket range): 3 consume logs, use_time = 4s each
			for i := range 3 {
				logs = append(logs, model.Log{
					UserId:    1,
					ChannelId: ch.Id,
					Type:      model.LogTypeConsume,
					ModelName: "gpt-4o",
					UseTime:   4,
					Group:     "vip",
					CreatedAt: processStart.Add(-10 * time.Hour).Unix(),
					RequestId: fmt.Sprintf("m-300s-%d", i),
				})
			}
			// 48h ago (3600s bucket range): 2 consume logs, use_time = 0 (zero latency edge case)
			for i := range 2 {
				logs = append(logs, model.Log{
					UserId:    1,
					ChannelId: ch.Id,
					Type:      model.LogTypeConsume,
					ModelName: "claude-sonnet-4-5",
					UseTime:   0,
					Group:     "default",
					CreatedAt: processStart.Add(-48 * time.Hour).Unix(),
					RequestId: fmt.Sprintf("m-3600s-%d", i),
				})
			}
			// 2050 error logs (> 2000 keyset page size) at identical/adjacent timestamps
			errTs := processStart.Add(-25 * time.Minute).Unix()
			for i := range 2050 {
				logs = append(logs, model.Log{
					UserId:    1,
					ChannelId: ch.Id,
					Type:      model.LogTypeError,
					ModelName: "gpt-4o",
					UseTime:   1,
					Group:     "default",
					Content:   "status_code=502 upstream bad gateway",
					Other:     `{"status_code":502,"error_code":"bad_gateway","error_type":"upstream_error"}`,
					CreatedAt: errTs - int64(i%2),
					RequestId: fmt.Sprintf("m-err-%d", i),
				})
			}
			require.NoError(t, model.LOG_DB.CreateInBatches(&logs, 250).Error)

			// 4. Verify Store historical backfill across 24h and 7d windows.
			now := processStart
			store := channelhealth.NewStore(func() time.Time { return now })
			now = processStart.Add(5 * time.Minute)

			rep24h := store.QueryChannelHealth(context.Background(), &ch, channelhealth.Window24h, common.RoleRootUser)
			assert.True(t, rep24h.HasHistoricalBackfill)
			assert.Equal(t, int64(4+3+2050), rep24h.TotalRequests)
			assert.Equal(t, int64(7), rep24h.SuccessCount)
			assert.Equal(t, int64(2050), rep24h.ErrorCount)
			require.NotEmpty(t, rep24h.ErrorCodes)
			assert.Equal(t, 502, rep24h.ErrorCodes[0].StatusCode)

			rep7d := store.QueryChannelHealth(context.Background(), &ch, channelhealth.Window7d, common.RoleRootUser)
			assert.Equal(t, int64(4+3+2+2050), rep7d.TotalRequests)
			assert.Equal(t, int64(9), rep7d.SuccessCount)

			// 5. Verify model disable/restore (UpdateChannelOtherInfo + abilities table) and options bulk persistence.
			changed, err := model.DisableChannelModel(ch.Id, "gpt-4o", "matrix test ban", model.ChannelModelBanSourceManual, 0)
			require.NoError(t, err)
			assert.True(t, changed)

			var disabledCount int64
			require.NoError(t, model.DB.Model(&model.Ability{}).Where("channel_id = ? AND model = ? AND enabled = ?", ch.Id, "gpt-4o", false).Count(&disabledCount).Error)
			assert.Equal(t, int64(2), disabledCount) // default + vip

			restored, err := model.EnableChannelModel(ch.Id, "gpt-4o")
			require.NoError(t, err)
			assert.True(t, restored)

			var enabledCount int64
			require.NoError(t, model.DB.Model(&model.Ability{}).Where("channel_id = ? AND model = ? AND enabled = ?", ch.Id, "gpt-4o", true).Count(&enabledCount).Error)
			assert.Equal(t, int64(2), enabledCount)

			textCfg := operation_setting.DefaultChannelHealthTextTestSetting()
			textCfg.Suites = []operation_setting.ChannelHealthTextTestSuite{
				{
					ID:   "bank_matrix",
					Name: "多数据库题库验证",
					Cases: []operation_setting.ChannelHealthTextTestCase{
						{ID: "q1", Title: "Q1", Category: "logic", Weight: 10, Prompt: "1+1=?", ExpectedAnswer: "2", MatchMode: "exact", Enabled: true},
					},
				},
			}
			require.NoError(t, model.UpdateOptionsBulk(textCfg.ToOptionMap()))

			// 6. Verify controller endpoints reading reserved `group` column (`GetChannelsHealthSummary`, `GetPublicGroupHealthSummary`, `GetChannelHealthTextTestConfig`).
			resetPublicGroupHealthCache()
			gin.SetMode(gin.TestMode)
			r := gin.New()
			r.GET("/api/channel/health/summary", GetChannelsHealthSummary)
			r.GET("/api/channel/health/groups", GetPublicGroupHealthSummary)
			r.GET("/api/channel/health/text-test", GetChannelHealthTextTestConfig)

			for _, path := range []string{
				"/api/channel/health/summary?window=24h",
				"/api/channel/health/groups?window=24h",
				"/api/channel/health/text-test",
			} {
				rec := httptest.NewRecorder()
				r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
				require.Equal(t, http.StatusOK, rec.Code, "path=%s body=%s", path, rec.Body.String())
			}
		})
	}
}
