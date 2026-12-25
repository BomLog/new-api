package openai

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/relayconvert"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"

	"github.com/samber/lo"

	"github.com/gin-gonic/gin"
)

type openAIMessageOutput struct {
	Content          json.RawMessage `json:"content"`
	ReasoningContent json.RawMessage `json:"reasoning_content"`
	Reasoning        json.RawMessage `json:"reasoning"`
	ReasoningDetails json.RawMessage `json:"reasoning_details"`
	Thinking         json.RawMessage `json:"thinking"`
	Refusal          json.RawMessage `json:"refusal"`
	ToolCalls        json.RawMessage `json:"tool_calls"`
	FunctionCall     json.RawMessage `json:"function_call"`
	Audio            json.RawMessage `json:"audio"`
	Annotations      json.RawMessage `json:"annotations"`
	Images           json.RawMessage `json:"images"`
}

// Keep raw content because compatible Chat providers may use an array of parts.
type chatStreamFrame struct {
	Choices []struct {
		Index        int                 `json:"index"`
		FinishReason *string             `json:"finish_reason"`
		Text         json.RawMessage     `json:"text"`
		Delta        openAIMessageOutput `json:"delta"`
	} `json:"choices"`
	Error any        `json:"error"`
	Usage *dto.Usage `json:"usage"`
}

func (m *openAIMessageOutput) hasOutput() bool {
	return hasChatContent(m.Content) || hasNonEmptyJSONValue(m.ReasoningContent) ||
		hasNonEmptyJSONValue(m.Reasoning) || hasNonEmptyJSONValue(m.ReasoningDetails) ||
		hasNonEmptyJSONValue(m.Thinking) ||
		hasNonEmptyJSONValue(m.Refusal) || hasNonEmptyJSONValue(m.ToolCalls) ||
		hasNonEmptyJSONValue(m.FunctionCall) || hasNonEmptyJSONValue(m.Audio) ||
		hasNonEmptyJSONValue(m.Annotations) || hasNonEmptyJSONValue(m.Images)
}

// A content array may contain only empty text placeholders. Preserve actual
// whitespace tokens and non-text parts even when the upstream reports zero.
func hasChatContent(raw json.RawMessage) bool {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || raw[0] != '[' {
		return hasNonEmptyJSONValue(raw)
	}
	var parts []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if err := common.Unmarshal(raw, &parts); err != nil {
		return true
	}
	for _, part := range parts {
		if part.Text != "" || (part.Type != "" && part.Type != "text" && part.Type != "output_text") {
			return true
		}
	}
	return false
}

type responsesStreamOutputItemProbe struct {
	Type             string          `json:"type"`
	Name             string          `json:"name"`
	Result           string          `json:"result"`
	EncryptedContent string          `json:"encrypted_content"`
	Arguments        json.RawMessage `json:"arguments"`
	Input            json.RawMessage `json:"input"`
	Output           json.RawMessage `json:"output"`
	Code             json.RawMessage `json:"code"`
	Content          []struct {
		Text        json.RawMessage `json:"text"`
		Refusal     json.RawMessage `json:"refusal"`
		Audio       json.RawMessage `json:"audio"`
		Transcript  json.RawMessage `json:"transcript"`
		Annotations json.RawMessage `json:"annotations"`
	} `json:"content"`
	Summary []struct {
		Text json.RawMessage `json:"text"`
	} `json:"summary"`
}

type responsesStreamOutputProbe struct {
	Type            string          `json:"type"`
	Delta           json.RawMessage `json:"delta"`
	Text            json.RawMessage `json:"text"`
	Refusal         json.RawMessage `json:"refusal"`
	Arguments       json.RawMessage `json:"arguments"`
	Input           json.RawMessage `json:"input"`
	Code            json.RawMessage `json:"code"`
	Audio           json.RawMessage `json:"audio"`
	Transcript      json.RawMessage `json:"transcript"`
	Annotation      json.RawMessage `json:"annotation"`
	PartialImageB64 json.RawMessage `json:"partial_image_b64"`
	Part            *struct {
		Text        json.RawMessage `json:"text"`
		Refusal     json.RawMessage `json:"refusal"`
		Audio       json.RawMessage `json:"audio"`
		Transcript  json.RawMessage `json:"transcript"`
		Annotations json.RawMessage `json:"annotations"`
	} `json:"part"`
	Item     *responsesStreamOutputItemProbe `json:"item"`
	Response *struct {
		Output []responsesStreamOutputItemProbe `json:"output"`
	} `json:"response"`
}

func hasNonEmptyJSONValue(raw json.RawMessage) bool {
	b := bytes.TrimSpace(raw)
	if len(b) == 0 || bytes.Equal(b, []byte("null")) || bytes.Equal(b, []byte(`""`)) {
		return false
	}
	if len(b) >= 2 && ((b[0] == '[' && b[len(b)-1] == ']') || (b[0] == '{' && b[len(b)-1] == '}')) {
		return len(bytes.TrimSpace(b[1:len(b)-1])) > 0
	}
	return true
}

func responsesOutputItemHasOutput(item *responsesStreamOutputItemProbe) bool {
	if item == nil {
		return false
	}
	switch item.Type {
	case "message":
		for i := range item.Content {
			c := &item.Content[i]
			if hasNonEmptyJSONValue(c.Text) ||
				hasNonEmptyJSONValue(c.Refusal) ||
				hasNonEmptyJSONValue(c.Audio) ||
				hasNonEmptyJSONValue(c.Transcript) ||
				hasNonEmptyJSONValue(c.Annotations) {
				return true
			}
		}
		return false
	case "reasoning":
		if item.EncryptedContent != "" {
			return true
		}
		for i := range item.Summary {
			if hasNonEmptyJSONValue(item.Summary[i].Text) {
				return true
			}
		}
		for i := range item.Content {
			if hasNonEmptyJSONValue(item.Content[i].Text) {
				return true
			}
		}
		return false
	case dto.ResponsesOutputTypeImageGenerationCall:
		return item.Result != ""
	case dto.BuildInCallFunctionCall, "custom_tool_call", "mcp_call":
		return item.Name != "" ||
			hasNonEmptyJSONValue(item.Arguments) ||
			hasNonEmptyJSONValue(item.Input) ||
			hasNonEmptyJSONValue(item.Output)
	case dto.BuildInCallWebSearchCall, dto.BuildInCallFileSearchCall, "code_interpreter_call", "computer_call":
		return true
	default:
		for i := range item.Content {
			c := &item.Content[i]
			if hasNonEmptyJSONValue(c.Text) || hasNonEmptyJSONValue(c.Refusal) || hasNonEmptyJSONValue(c.Audio) {
				return true
			}
		}
		return hasNonEmptyJSONValue(item.Output) || hasNonEmptyJSONValue(item.Code)
	}
}

// HasOpenAIStreamOutput reports whether an OpenAI Chat Completions or
// Completions SSE data payload carries generated output rather than role-only,
// empty-content, keepalive, or usage-only metadata.
func HasOpenAIStreamOutput(data string) bool {
	var chunk chatStreamFrame
	if err := common.UnmarshalJsonStr(data, &chunk); err != nil {
		return false
	}
	for _, choice := range chunk.Choices {
		if hasNonEmptyJSONValue(choice.Text) || choice.Delta.hasOutput() {
			return true
		}
	}
	return false
}

// The Chat DTO does not retain every output field, such as audio or legacy completions text.
func chatHasOutput(body []byte) bool {
	var reply struct {
		Choices []struct {
			Text    json.RawMessage     `json:"text"`
			Message openAIMessageOutput `json:"message"`
		} `json:"choices"`
	}
	if err := common.Unmarshal(body, &reply); err != nil {
		return true
	}
	for _, choice := range reply.Choices {
		if hasNonEmptyJSONValue(choice.Text) || choice.Message.hasOutput() {
			return true
		}
	}
	return false
}

// HasResponsesStreamOutput reports whether an OpenAI Responses (SSE, WebSocket,
// or Realtime) event carries generated output rather than lifecycle, handshake,
// empty item/part scaffolding, or error metadata.
func HasResponsesStreamOutput(data string) bool {
	var probe responsesStreamOutputProbe
	if err := common.UnmarshalJsonStr(data, &probe); err != nil {
		return false
	}
	switch probe.Type {
	case "", "error", "response.error", "response.failed",
		"response.created", "response.queued", "response.in_progress",
		"response.cancelled", "response.canceled":
		return false
	case "response.output_text.annotation.added":
		return hasNonEmptyJSONValue(probe.Annotation)
	case "response.image_generation_call.partial_image":
		return hasNonEmptyJSONValue(probe.PartialImageB64)
	case "response.content_part.added", "response.content_part.done",
		"response.reasoning_summary_part.added", "response.reasoning_summary_part.done":
		return probe.Part != nil && (hasNonEmptyJSONValue(probe.Part.Text) ||
			hasNonEmptyJSONValue(probe.Part.Refusal) ||
			hasNonEmptyJSONValue(probe.Part.Audio) ||
			hasNonEmptyJSONValue(probe.Part.Transcript) ||
			hasNonEmptyJSONValue(probe.Part.Annotations))
	case "response.output_text.done", "response.reasoning_text.done", "response.reasoning_summary_text.done":
		return hasNonEmptyJSONValue(probe.Text)
	case "response.refusal.done":
		return hasNonEmptyJSONValue(probe.Refusal)
	case "response.function_call_arguments.done", "response.mcp_call_arguments.done":
		return hasNonEmptyJSONValue(probe.Arguments)
	case "response.custom_tool_call_input.done":
		return hasNonEmptyJSONValue(probe.Input)
	case "response.code_interpreter_call_code.done":
		return hasNonEmptyJSONValue(probe.Code)
	case "response.audio.done":
		return hasNonEmptyJSONValue(probe.Audio)
	case "response.audio.transcript.done":
		return hasNonEmptyJSONValue(probe.Transcript)
	case dto.ResponsesOutputTypeItemAdded, dto.ResponsesOutputTypeItemDone:
		return responsesOutputItemHasOutput(probe.Item)
	case "response.completed", "response.done", "response.incomplete":
		if probe.Response == nil {
			return false
		}
		for i := range probe.Response.Output {
			if responsesOutputItemHasOutput(&probe.Response.Output[i]) {
				return true
			}
		}
		return false
	default:
		if strings.HasSuffix(probe.Type, ".delta") {
			return hasNonEmptyJSONValue(probe.Delta)
		}
		return false
	}
}

// 辅助函数
func HandleStreamFormat(c *gin.Context, info *relaycommon.RelayInfo, data string, forceFormat bool, thinkToContent bool) error {
	switch info.RelayFormat {
	case types.RelayFormatOpenAI:
		info.SendResponseCount++
		return sendStreamData(c, info, data, forceFormat, thinkToContent)
	case types.RelayFormatClaude:
		return handleClaudeFormat(c, data, info, nil)
	case types.RelayFormatGemini:
		// The stateful relaykit path owns its chunk counter so multi-hop and
		// direct conversions observe the same stream state semantics.
		return handleGeminiFormat(c, data, info)
	}
	return nil
}

func handleClaudeFormat(c *gin.Context, data string, info *relaycommon.RelayInfo, finalUsage *dto.Usage) error {
	state := info.EnsureClaudeConvertInfo()
	if state.Done {
		return nil
	}
	var streamResponse dto.ChatCompletionsStreamResponse
	if err := common.Unmarshal(common.StringToByteSlice(data), &streamResponse); err != nil {
		return err
	}

	// The Chat DTO has no error field. An upstream error must not turn
	// into a successful usage-only chunk when the host supplies finalUsage.
	if info.StreamStatus.ResponseFailed() && (len(streamResponse.Choices) == 0 || streamResponse.IsFinished()) {
		state.Done = true
		helper.StreamErrorData(c, info.RelayFormat, types.NewError(fmt.Errorf("upstream chat stream failed"), types.ErrorCodeBadResponse))
		return nil
	}
	// Preserve provider-specific normalization (for example cache hits)
	// on a real usage frame. Never turn an estimate into an upstream event.
	if finalUsage != nil && streamResponse.Usage != nil {
		streamResponse.Usage = dto.MergeUsageNonZero(streamResponse.Usage, finalUsage)
	}
	// Count each decoded chunk here, including the buffered final chunk.
	// The converter owns the message lifecycle independently of this count.
	info.IncrSendResponseCount()
	result, err := service.ConvertStreamResponse(c, info, types.RelayFormatClaude, &streamResponse)
	if err != nil {
		return err
	}
	claudeResponses, ok := result.Value.([]*dto.ClaudeResponse)
	if !ok {
		return fmt.Errorf("expected Claude stream responses, got %T", result.Value)
	}
	// The converter waits for trailing usage after a finish. If no finish
	// arrived, only a clean [DONE] can confirm completion.
	if finalUsage != nil && !state.Done {
		end := info.StreamStatus.OutcomeSnapshot()
		if end.Response == relaycommon.ResponseOutcomeCompleted ||
			(end.Response == relaycommon.ResponseOutcomeUnknown && end.EndReason == relaycommon.StreamEndReasonDone && !end.HasErrors) {
			// Fill gaps with the host estimate without modifying the billing snapshot.
			fallback := dto.MergeUsageNonZero(nil, finalUsage)
			state.Usage = dto.MergeUsageNonZero(fallback, state.Usage)
			claudeResponses = append(claudeResponses, relayconvert.FinalizeStreamResponseOpenAI2Claude(info)...)
		}
	}
	for _, resp := range claudeResponses {
		if resp.Type == "error" {
			info.StreamStatus.MarkFailed(string(types.ErrorCodeBadResponse), "api_error", 0)
		}
		helper.ClaudeData(c, *resp)
	}
	return nil
}

func handleGeminiFormat(c *gin.Context, data string, info *relaycommon.RelayInfo) error {
	var streamResponse dto.ChatCompletionsStreamResponse
	if err := common.Unmarshal(common.StringToByteSlice(data), &streamResponse); err != nil {
		logger.LogError(c, common.LogText("failed to unmarshal stream response: %s", err.Error()))
		return err
	}

	state, err := chatToGeminiStreamState(info, &streamResponse)
	if err != nil {
		return err
	}
	results, err := service.ConvertStreamResponseChunk(c, info, state, &streamResponse)
	if err != nil {
		return err
	}
	return sendGeminiStreamResults(c, results)
}

func chatToGeminiStreamState(info *relaycommon.RelayInfo, streamResponse *dto.ChatCompletionsStreamResponse) (*relayconvert.ResponseStreamState, error) {
	if info != nil && info.ChatToGeminiStreamState != nil {
		state, ok := info.ChatToGeminiStreamState.(*relayconvert.ResponseStreamState)
		if !ok || state == nil {
			return nil, fmt.Errorf("invalid Chat-to-Gemini stream state %T", info.ChatToGeminiStreamState)
		}
		return state, nil
	}

	state, err := relayconvert.NewResponseStreamState(types.RelayFormatOpenAI, types.RelayFormatGemini, relayconvert.ResponseStreamOptions{
		ID:      streamResponse.Id,
		Model:   streamResponse.Model,
		Created: streamResponse.Created,
	})
	if err != nil {
		return nil, err
	}
	if info != nil {
		info.ChatToGeminiStreamState = state
	}
	return state, nil
}

func sendGeminiStreamResults(c *gin.Context, results []relayconvert.ResponseResult) error {
	for _, result := range results {
		geminiResponse, ok := result.Value.(*dto.GeminiChatResponse)
		if !ok {
			return fmt.Errorf("expected Gemini stream response, got %T", result.Value)
		}
		if geminiResponse == nil {
			continue
		}
		data, err := common.Marshal(geminiResponse)
		if err != nil {
			logger.LogError(c, common.LogText("failed to marshal gemini response: %s", err.Error()))
			return err
		}
		c.Render(-1, common.CustomEvent{Data: "data: " + string(data)})
		_ = helper.FlushWriter(c)
	}
	return nil
}

func ProcessStreamResponse(streamResponse dto.ChatCompletionsStreamResponse, responseTextBuilder *strings.Builder, toolCount *int) error {
	for _, choice := range streamResponse.Choices {
		responseTextBuilder.WriteString(choice.Delta.GetContentString())
		responseTextBuilder.WriteString(choice.Delta.GetReasoningContent())
		if choice.Delta.ToolCalls != nil {
			if len(choice.Delta.ToolCalls) > *toolCount {
				*toolCount = len(choice.Delta.ToolCalls)
			}
			for _, tool := range choice.Delta.ToolCalls {
				responseTextBuilder.WriteString(tool.Function.Name)
				responseTextBuilder.WriteString(tool.Function.Arguments)
			}
		}
	}
	return nil
}

func processTokenData(info *relaycommon.RelayInfo, data string, responseTextBuilder *strings.Builder, toolCount *int) error {
	switch info.RelayMode {
	case relayconstant.RelayModeChatCompletions:
		var streamResponse dto.ChatCompletionsStreamResponse
		if err := common.UnmarshalJsonStr(data, &streamResponse); err != nil {
			return err
		}
		info.ObserveResponseModel(streamResponse.Model)
		return ProcessStreamResponse(streamResponse, responseTextBuilder, toolCount)
	case relayconstant.RelayModeCompletions:
		var streamResponse dto.CompletionsStreamResponse
		if err := common.UnmarshalJsonStr(data, &streamResponse); err != nil {
			return err
		}
		processCompletionsStreamResponse(streamResponse, responseTextBuilder)
	}
	return nil
}

func processCompletionsStreamResponse(streamResponse dto.CompletionsStreamResponse, responseTextBuilder *strings.Builder) {
	for _, choice := range streamResponse.Choices {
		responseTextBuilder.WriteString(choice.Text)
	}
}

func handleLastResponse(lastStreamData string, responseId *string, createAt *int64,
	systemFingerprint *string, model *string, usage **dto.Usage,
	containStreamUsage *bool, info *relaycommon.RelayInfo,
	shouldSendLastResp *bool) error {

	var lastStreamResponse dto.ChatCompletionsStreamResponse
	if err := common.Unmarshal(common.StringToByteSlice(lastStreamData), &lastStreamResponse); err != nil {
		return err
	}

	*responseId = lastStreamResponse.Id
	*createAt = lastStreamResponse.Created
	*systemFingerprint = lastStreamResponse.GetSystemFingerprint()
	*model = lastStreamResponse.Model

	if service.ValidUsage(lastStreamResponse.Usage) {
		*containStreamUsage = true
		*usage = dto.MergeUsageNonZero(*usage, lastStreamResponse.Usage)
		if !info.ShouldIncludeUsage {
			*shouldSendLastResp = lo.SomeBy(lastStreamResponse.Choices, func(choice dto.ChatCompletionsStreamResponseChoice) bool {
				return choice.Delta.GetContentString() != "" || choice.Delta.GetReasoningContent() != ""
			})
		}
	}

	return nil
}

func HandleFinalResponse(c *gin.Context, info *relaycommon.RelayInfo, lastStreamData string,
	responseId string, createAt int64, model string, systemFingerprint string,
	usage *dto.Usage, containStreamUsage bool) {

	switch info.RelayFormat {
	case types.RelayFormatOpenAI:
		if info.ShouldIncludeUsage && !containStreamUsage {
			response := helper.GenerateFinalUsageResponse(responseId, createAt, model, *usage)
			response.SetSystemFingerprint(systemFingerprint)
			helper.ObjectData(c, response)
		}
		helper.Done(c)

	case types.RelayFormatClaude:
		if lastStreamData == "" {
			return
		}
		if err := handleClaudeFormat(c, lastStreamData, info, usage); err != nil {
			common.SysLog(common.LogText("error converting Claude stream response: %s", err.Error()))
		}

	case types.RelayFormatGemini:
		var streamResponse dto.ChatCompletionsStreamResponse
		if err := common.Unmarshal(common.StringToByteSlice(lastStreamData), &streamResponse); err != nil {
			common.SysLog(common.LogText("error unmarshalling stream response: %s", err.Error()))
			return
		}

		state, err := chatToGeminiStreamState(info, &streamResponse)
		if err != nil {
			common.SysLog(common.LogText("error creating Gemini stream state: %s", err.Error()))
			return
		}
		state.SetUsage(usage)

		results, err := service.ConvertStreamResponseChunk(c, info, state, &streamResponse)
		if err != nil {
			common.SysLog(common.LogText("error converting final Gemini stream response: %s", err.Error()))
			return
		}
		if err := sendGeminiStreamResults(c, results); err != nil {
			common.SysLog(common.LogText("error sending final Gemini stream response: %s", err.Error()))
			return
		}

		results, err = service.FinalizeStreamResponse(c, info, state)
		if err != nil {
			common.SysLog(common.LogText("error finalizing Gemini stream response: %s", err.Error()))
			return
		}
		if err := sendGeminiStreamResults(c, results); err != nil {
			common.SysLog(common.LogText("error sending finalized Gemini stream response: %s", err.Error()))
		}
	}
}
