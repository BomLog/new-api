package controller

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	channelhealth "github.com/QuantumNous/new-api/pkg/channel_health"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/samber/lo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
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
		{Id: 1, Name: "OpenAI Main", Status: common.ChannelStatusEnabled, Models: "gpt-4o,gpt-4o-mini", TestModel: &defaultModel},
		{Id: 2, Name: "Claude Main", Status: common.ChannelStatusEnabled, Models: "claude-sonnet-4-5,gpt-4o-mini"},
		{Id: 3, Name: "Disabled Ch", Status: common.ChannelStatusManuallyDisabled, Models: "gpt-4o-mini"},
	}

	defaultTargets := resolveChannelHealthTextTestTargets(channels, operation_setting.DefaultChannelHealthTextTestSetting())
	require.Len(t, defaultTargets, 2)
	assert.Equal(t, "gpt-4o-mini", defaultTargets[0].Model)
	assert.Equal(t, "claude-sonnet-4-5", defaultTargets[1].Model)

	cfg := operation_setting.DefaultChannelHealthTextTestSetting()
	cfg.Prompt = "Which is larger: 9.11 or 9.9?"
	cfg.ReasoningEffort = "high"
	cfg.ExpectedAnswer = "9.9"
	cfg.MatchMode = operation_setting.TextTestMatchContains
	cfg.FailOnMismatch = true
	cfg.Models = []string{"gpt-4o-mini", "claude-sonnet-4-5"}
	cfg.ChannelIDs = []int{1, 2}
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

	// IQ answer mismatch sorts first, carries error_code = iq_answer_mismatch & reasoning preview.
	assert.False(t, run.Items[0].Success)
	require.NotNil(t, run.Items[0].AnswerMatched)
	assert.False(t, *run.Items[0].AnswerMatched)
	assert.Equal(t, "iq_answer_mismatch", run.Items[0].ErrorCode)
	assert.Equal(t, "11 > 9 so 9.11", run.Items[0].ReasoningPreview)
	assert.Equal(t, 18, run.Items[0].ReasoningTokens)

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
