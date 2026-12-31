package openai

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestHasOpenAIStreamOutput(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		data string
		want bool
	}{
		{
			name: "role and empty content keepalive chunk",
			data: `{"id":"chatcmpl-1","object":"chat.completion.chunk","created":1700000005,"model":"gpt-4o","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}`,
			want: false,
		},
		{
			name: "role only chunk",
			data: `{"id":"chatcmpl-1","object":"chat.completion.chunk","created":1700000000,"model":"gpt-4o","choices":[{"index":0,"delta":{"role":"assistant"}}]}`,
			want: false,
		},
		{
			name: "null content and empty tool calls",
			data: `{"choices":[{"index":0,"delta":{"role":"assistant","content":null,"reasoning_content":null,"tool_calls":[]},"finish_reason":null}]}`,
			want: false,
		},
		{
			name: "usage only chunk with empty choices",
			data: `{"id":"chatcmpl-1","choices":[],"usage":{"prompt_tokens":100,"completion_tokens":0,"total_tokens":100}}`,
			want: false,
		},
		{
			name: "zero output content filter terminal chunk",
			data: `{"choices":[{"index":0,"delta":{"content":""},"finish_reason":"content_filter"}],"usage":{"prompt_tokens":100,"completion_tokens":0,"total_tokens":100}}`,
			want: false,
		},
		{
			name: "legacy completions empty text",
			data: `{"choices":[{"index":0,"text":"","finish_reason":null}]}`,
			want: false,
		},
		{
			name: "inline error object",
			data: `{"error":{"message":"upstream failed","type":"server_error"}}`,
			want: false,
		},
		{
			name: "non-json payload",
			data: `not-json`,
			want: false,
		},
		{
			name: "text content token",
			data: `{"choices":[{"index":0,"delta":{"content":"Hello"}}]}`,
			want: true,
		},
		{
			name: "whitespace content token",
			data: `{"choices":[{"index":0,"delta":{"content":" "}}]}`,
			want: true,
		},
		{
			name: "reasoning_content token",
			data: `{"choices":[{"index":0,"delta":{"reasoning_content":"The"}}]}`,
			want: true,
		},
		{
			name: "reasoning alias token",
			data: `{"choices":[{"index":0,"delta":{"reasoning":"Step 1"}}]}`,
			want: true,
		},
		{
			name: "reasoning_details array",
			data: `{"choices":[{"index":0,"delta":{"reasoning_details":[{"type":"reasoning.text","text":"step"}]}}]}`,
			want: true,
		},
		{
			name: "refusal token",
			data: `{"choices":[{"index":0,"delta":{"refusal":"I cannot help with that."}}]}`,
			want: true,
		},
		{
			name: "tool_calls chunk",
			data: `{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"get_weather","arguments":""}}]}}]}`,
			want: true,
		},
		{
			name: "legacy function_call chunk",
			data: `{"choices":[{"index":0,"delta":{"function_call":{"name":"get_weather","arguments":""}}}]}`,
			want: true,
		},
		{
			name: "audio chunk",
			data: `{"choices":[{"index":0,"delta":{"audio":{"id":"audio_1","data":"//uQ"}}}]}`,
			want: true,
		},
		{
			name: "annotations chunk",
			data: `{"choices":[{"index":0,"delta":{"annotations":[{"type":"url_citation"}]}}]}`,
			want: true,
		},
		{
			name: "multimodal content array",
			data: `{"choices":[{"index":0,"delta":{"content":[{"type":"text","text":"Hi"}]}}]}`,
			want: true,
		},
		{
			name: "legacy completions non-empty text",
			data: `{"choices":[{"index":0,"text":"Hello"}]}`,
			want: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, tt.want, HasOpenAIStreamOutput(tt.data))
		})
	}
}

func TestOaiStreamHandler_FirstResponseTimeSkipsEmptyChunks(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })

	pr, pw := io.Pipe()
	go func() {
		defer pw.Close()
		_, _ = fmt.Fprint(pw, "data: {\"id\":\"chatcmpl-1\",\"object\":\"chat.completion.chunk\",\"created\":1700000005,\"model\":\"gpt-4o\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"},\"finish_reason\":null}]}\n\n")
		time.Sleep(80 * time.Millisecond)
		_, _ = fmt.Fprint(pw, "data: {\"id\":\"chatcmpl-1\",\"object\":\"chat.completion.chunk\",\"created\":1700000000,\"model\":\"gpt-4o\",\"choices\":[{\"index\":0,\"delta\":{\"reasoning_content\":\"Think\"},\"finish_reason\":null}]}\n\n")
		_, _ = fmt.Fprint(pw, "data: {\"id\":\"chatcmpl-1\",\"object\":\"chat.completion.chunk\",\"created\":1700000000,\"model\":\"gpt-4o\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Hello\"},\"finish_reason\":null}]}\n\n")
		_, _ = fmt.Fprint(pw, "data: {\"id\":\"chatcmpl-1\",\"object\":\"chat.completion.chunk\",\"created\":1700000000,\"model\":\"gpt-4o\",\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":100,\"completion_tokens\":10,\"total_tokens\":110}}\n\n")
		_, _ = fmt.Fprint(pw, "data: [DONE]\n\n")
	}()

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	stream := true
	info, err := relaycommon.GenRelayInfo(c, types.RelayFormatOpenAI, &dto.GeneralOpenAIRequest{Model: "gpt-4o", Stream: &stream}, nil)
	require.NoError(t, err)
	info.ChannelMeta = &relaycommon.ChannelMeta{UpstreamModelName: "gpt-4o"}
	info.DisablePing = true

	usage, apiErr := OaiStreamHandler(c, info, &http.Response{Body: pr})
	require.Nil(t, apiErr)
	require.NotNil(t, usage)
	assert.Equal(t, 100, usage.PromptTokens)
	assert.Equal(t, 10, usage.CompletionTokens)
	assert.True(t, info.HasSendResponse())
	assert.GreaterOrEqual(t, info.FirstResponseTime.Sub(info.StartTime), 70*time.Millisecond)
	assert.Contains(t, recorder.Body.String(), `"reasoning_content":"Think"`)
	assert.Contains(t, recorder.Body.String(), `"content":"Hello"`)
}

func TestOaiStreamHandler_ZeroOutputDoesNotSetFirstResponseTime(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })

	body := strings.Join([]string{
		`data: {"id":"chatcmpl-2","object":"chat.completion.chunk","created":1700000005,"model":"gpt-4o-mini","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}`,
		`data: {"id":"chatcmpl-2","object":"chat.completion.chunk","created":1700000000,"model":"gpt-4o-mini","choices":[{"index":0,"delta":{"content":""},"finish_reason":"content_filter"}],"usage":{"prompt_tokens":100,"completion_tokens":0,"total_tokens":100}}`,
		`data: [DONE]`,
		``,
	}, "\n\n")

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	stream := true
	info, err := relaycommon.GenRelayInfo(c, types.RelayFormatOpenAI, &dto.GeneralOpenAIRequest{Model: "gpt-4o-mini", Stream: &stream}, nil)
	require.NoError(t, err)
	info.ChannelMeta = &relaycommon.ChannelMeta{UpstreamModelName: "gpt-4o-mini"}
	info.DisablePing = true

	usage, apiErr := OaiStreamHandler(c, info, &http.Response{Body: io.NopCloser(strings.NewReader(body))})
	require.Nil(t, apiErr)
	require.NotNil(t, usage)
	assert.Equal(t, 0, usage.CompletionTokens)
	assert.False(t, info.HasSendResponse())
}

func TestHasResponsesStreamOutput(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		data string
		want bool
	}{
		{
			name: "response.created lifecycle event",
			data: `{"type":"response.created","response":{"id":"resp_1","status":"in_progress","output":[]}}`,
			want: false,
		},
		{
			name: "response.queued lifecycle event",
			data: `{"type":"response.queued","response":{"id":"resp_1","status":"queued","output":[]}}`,
			want: false,
		},
		{
			name: "response.in_progress lifecycle event",
			data: `{"type":"response.in_progress","response":{"id":"resp_1","status":"in_progress","output":[]}}`,
			want: false,
		},
		{
			name: "empty message output_item.added",
			data: `{"type":"response.output_item.added","item":{"id":"msg_1","type":"message","role":"assistant","status":"in_progress","content":[]}}`,
			want: false,
		},
		{
			name: "empty reasoning output_item.added",
			data: `{"type":"response.output_item.added","item":{"id":"rs_1","type":"reasoning","status":"in_progress","summary":[]}}`,
			want: false,
		},
		{
			name: "empty content_part.added",
			data: `{"type":"response.content_part.added","part":{"type":"output_text","text":""}}`,
			want: false,
		},
		{
			name: "empty reasoning_summary_part.added",
			data: `{"type":"response.reasoning_summary_part.added","part":{"type":"summary_text","text":""}}`,
			want: false,
		},
		{
			name: "empty output_text.delta",
			data: `{"type":"response.output_text.delta","delta":""}`,
			want: false,
		},
		{
			name: "image_generation_call output_item.added without result",
			data: `{"type":"response.output_item.added","item":{"id":"img_1","type":"image_generation_call","status":"in_progress"}}`,
			want: false,
		},
		{
			name: "response.failed error event",
			data: `{"type":"response.failed","response":{"id":"resp_1","status":"failed","error":{"message":"upstream error"}}}`,
			want: false,
		},
		{
			name: "realtime session.created handshake",
			data: `{"type":"session.created","session":{"id":"sess_1"}}`,
			want: false,
		},
		{
			name: "empty response.completed",
			data: `{"type":"response.completed","response":{"id":"resp_1","status":"completed","output":[]}}`,
			want: false,
		},
		{
			name: "non-json payload",
			data: `not-json`,
			want: false,
		},
		{
			name: "output_text.delta token",
			data: `{"type":"response.output_text.delta","delta":"Hello"}`,
			want: true,
		},
		{
			name: "reasoning_summary_text.delta token",
			data: `{"type":"response.reasoning_summary_text.delta","delta":"Checking"}`,
			want: true,
		},
		{
			name: "reasoning_text.delta token",
			data: `{"type":"response.reasoning_text.delta","delta":"Step 1"}`,
			want: true,
		},
		{
			name: "refusal.delta token",
			data: `{"type":"response.refusal.delta","delta":"Cannot comply"}`,
			want: true,
		},
		{
			name: "function_call_arguments.delta token",
			data: `{"type":"response.function_call_arguments.delta","delta":"{\"city\":"}`,
			want: true,
		},
		{
			name: "custom_tool_call_input.delta token",
			data: `{"type":"response.custom_tool_call_input.delta","delta":"ls -la"}`,
			want: true,
		},
		{
			name: "audio.delta token",
			data: `{"type":"response.audio.delta","delta":"//uQ"}`,
			want: true,
		},
		{
			name: "annotation added",
			data: `{"type":"response.output_text.annotation.added","annotation":{"type":"url_citation","url":"https://example.com"}}`,
			want: true,
		},
		{
			name: "image partial image",
			data: `{"type":"response.image_generation_call.partial_image","partial_image_b64":"iVBORw0KGgo="}`,
			want: true,
		},
		{
			name: "function_call output_item.added",
			data: `{"type":"response.output_item.added","item":{"id":"fc_1","type":"function_call","name":"get_weather","arguments":""}}`,
			want: true,
		},
		{
			name: "encrypted reasoning output_item.done",
			data: `{"type":"response.output_item.done","item":{"id":"rs_1","type":"reasoning","encrypted_content":"gAAA..."}}`,
			want: true,
		},
		{
			name: "terminal response.completed with output",
			data: `{"type":"response.completed","response":{"id":"resp_1","status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"Done"}]}]}}`,
			want: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, tt.want, HasResponsesStreamOutput(tt.data))
		})
	}
}

func TestHandleStreamFormatPreservesToolCallDeltas(t *testing.T) {
	const calls = `[
		{"index":0,"function":{"arguments":"1}"}},
		{"index":1,"id":"call_2","type":"function","function":{"name":"lookup","arguments":""}}
	]`
	const data = `{"choices":[{"index":0,"delta":{"tool_calls":` + calls + `}}]}`

	for _, tc := range []struct {
		name                        string
		forceFormat, thinkToContent bool
	}{
		{"force_format", true, false},
		{"thinking_to_content", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			info := &relaycommon.RelayInfo{RelayFormat: types.RelayFormatOpenAI}
			require.NoError(t, HandleStreamFormat(c, info, data, tc.forceFormat, tc.thinkToContent))

			frame := strings.TrimPrefix(recorder.Body.String(), "data: ")
			assert.JSONEq(t, calls, ojson.Get(frame, "choices.0.delta.tool_calls").Raw)
		})
	}
}

func TestHasOpenAIImageAndAudioStreamOutput(t *testing.T) {
	t.Parallel()

	assert.False(t, hasOpenAIImageStreamOutput(`{"type":"error","error":{"message":"failed"}}`))
	assert.False(t, hasOpenAIImageStreamOutput(`{"type":"image_generation.in_progress"}`))
	assert.True(t, hasOpenAIImageStreamOutput(`{"type":"image_generation.partial_image","b64_json":"iVBORw0KGgo="}`))
	assert.True(t, hasOpenAIImageStreamOutput(`{"type":"image_generation.completed","b64_json":"iVBORw0KGgo="}`))

	assert.False(t, hasOpenAIAudioStreamOutput(`{"type":"speech.audio.done","usage":{"input_tokens":10,"output_tokens":20,"total_tokens":30}}`))
	assert.False(t, hasOpenAIAudioStreamOutput(`{"type":"error","error":{"message":"failed"}}`))
	assert.True(t, hasOpenAIAudioStreamOutput(`{"type":"speech.audio.delta","audio":"//uQ"}`))
}

func TestOaiResponsesStreamHandler_FirstResponseTimeSkipsLifecycleEvents(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })

	t.Run("records first response on first real output delta", func(t *testing.T) {
		pr, pw := io.Pipe()
		beforeOutputCh := make(chan time.Time, 1)
		go func() {
			defer pw.Close()
			_, _ = fmt.Fprint(pw, "data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_1\",\"status\":\"in_progress\",\"output\":[]}}\n\n")
			_, _ = fmt.Fprint(pw, "data: {\"type\":\"response.in_progress\",\"response\":{\"id\":\"resp_1\",\"status\":\"in_progress\",\"output\":[]}}\n\n")
			_, _ = fmt.Fprint(pw, "data: {\"type\":\"response.output_item.added\",\"item\":{\"id\":\"rs_1\",\"type\":\"reasoning\",\"status\":\"in_progress\",\"summary\":[]}}\n\n")
			_, _ = fmt.Fprint(pw, "data: {\"type\":\"response.reasoning_summary_part.added\",\"part\":{\"type\":\"summary_text\",\"text\":\"\"}}\n\n")
			time.Sleep(40 * time.Millisecond)
			beforeOutputCh <- time.Now()
			_, _ = fmt.Fprint(pw, "data: {\"type\":\"response.reasoning_summary_text.delta\",\"delta\":\"Thinking\"}\n\n")
			_, _ = fmt.Fprint(pw, "data: {\"type\":\"response.output_text.delta\",\"delta\":\"Hello\"}\n\n")
			_, _ = fmt.Fprint(pw, "data: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_1\",\"status\":\"completed\",\"usage\":{\"input_tokens\":10,\"output_tokens\":5,\"total_tokens\":15}}}\n\n")
		}()

		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)

		stream := true
		info, err := relaycommon.GenRelayInfo(c, types.RelayFormatOpenAIResponses, &dto.OpenAIResponsesRequest{Model: "gpt-5", Stream: &stream}, nil)
		require.NoError(t, err)
		info.ChannelMeta = &relaycommon.ChannelMeta{UpstreamModelName: "gpt-5"}
		info.DisablePing = true

		usage, apiErr := OaiResponsesStreamHandler(c, info, &http.Response{Body: pr})
		require.Nil(t, apiErr)
		require.NotNil(t, usage)
		beforeOutput := <-beforeOutputCh
		assert.True(t, info.HasSendResponse())
		assert.False(t, info.FirstResponseTime.Before(beforeOutput), "first response time must wait for actual output delta")
	})

	t.Run("failed stream after response.created does not record first response", func(t *testing.T) {
		body := strings.Join([]string{
			`data: {"type":"response.created","response":{"id":"resp_2","status":"in_progress","output":[]}}`,
			`data: {"type":"response.failed","response":{"id":"resp_2","status":"failed","error":{"message":"overloaded"}}}`,
			``,
		}, "\n\n")

		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)

		stream := true
		info, err := relaycommon.GenRelayInfo(c, types.RelayFormatOpenAIResponses, &dto.OpenAIResponsesRequest{Model: "gpt-5", Stream: &stream}, nil)
		require.NoError(t, err)
		info.ChannelMeta = &relaycommon.ChannelMeta{UpstreamModelName: "gpt-5"}
		info.DisablePing = true

		_, apiErr := OaiResponsesStreamHandler(c, info, &http.Response{Body: io.NopCloser(strings.NewReader(body))})
		require.Nil(t, apiErr)
		assert.False(t, info.HasSendResponse())
	})
}
func TestOaiStreamHandlerClaudeMessageFraming(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })

	const (
		role      = `data: {"id":"chat-1","choices":[{"delta":{"role":"assistant"}}]}`
		text      = `data: {"id":"chat-1","choices":[{"delta":{"content":"ok"}}]}`
		usage     = `"usage":{"prompt_tokens":11,"completion_tokens":2,"total_tokens":13}`
		stop      = `data: {"id":"chat-1","choices":[{"delta":{},"finish_reason":"stop"}],` + usage + `}`
		single    = `data: {"id":"chat-1","choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}],` + usage + `}`
		tool      = `data: {"id":"chat-1","choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"read","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}`
		usageOnly = `data: {"id":"chat-1","choices":[],` + usage + `}`
	)
	for _, tc := range []struct {
		name       string
		frames     []string
		stopReason string
	}{
		{"single frame", []string{single}, "end_turn"},
		{"separate stop", []string{text, stop}, "end_turn"},
		{"tool with trailing usage", []string{tool, usageOnly}, "tool_use"},
		{"trailing usage after message stop", []string{single, usageOnly}, "end_turn"},
		{"role before text", []string{role, text, stop}, "end_turn"},
		{"malformed frame before text", []string{"data: not-json", text, stop}, "end_turn"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
			stream := true
			info := relaycommon.GenRelayInfoClaude(c, &dto.ClaudeRequest{Model: "gpt-test", Stream: &stream})
			info.ChannelMeta = &relaycommon.ChannelMeta{UpstreamModelName: "gpt-test"}
			info.DisablePing = true

			body := strings.Join(tc.frames, "\n\n") + "\n\ndata: [DONE]\n\n"
			_, apiErr := OaiStreamHandler(c, info, &http.Response{Body: io.NopCloser(strings.NewReader(body))})
			require.Nil(t, apiErr)

			got := recorder.Body.String()
			var events []string
			for line := range strings.SplitSeq(got, "\n") {
				if event, ok := strings.CutPrefix(line, "event: "); ok {
					events = append(events, event)
				}
			}
			assert.Equal(t, []string{
				"message_start", "content_block_start", "content_block_delta",
				"content_block_stop", "message_delta", "message_stop",
			}, events)
			_, delta, ok := strings.Cut(got, "event: message_delta\n")
			require.True(t, ok)
			assert.Contains(t, delta, `"stop_reason":"`+tc.stopReason+`"`)
			assert.Contains(t, delta, `"input_tokens":11`)
			assert.Contains(t, delta, `"output_tokens":2`)
		})
	}
}

func TestOaiStreamHandlerClaudeFinalizesOnlyCleanOutput(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })

	const (
		role  = `data: {"id":"c","choices":[{"delta":{"role":"assistant"}}]}` + "\n\n"
		text  = `data: {"id":"c","choices":[{"delta":{"content":"hello"}}]}` + "\n\n"
		tool  = `data: {"id":"c","choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_a","function":{"name":"read","arguments":"{}"}}]}}]}` + "\n\n"
		usage = `data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":2}}` + "\n\n"
		done  = "data: [DONE]\n\n"
	)
	for _, tc := range []struct {
		name, body, stopReason string
		wantError              bool
	}{
		{"single text chunk", text + done, "end_turn", false},
		{"text after role", role + text + done, "end_turn", false},
		{"tool without finish reason", tool + done, "tool_use", false},
		{"empty", done, "", false},
		{"role only", role + done, "", false},
		{"role followed by usage", role + usage + done, "", false},
		{"empty object", "data: {}\n\n" + done, "", false},
		{"bare EOF", text, "", false},
		{"usage before EOF", text + usage, "", false},
		{"usage before done", text + usage + done, "end_turn", false},
		{"explicit stop before EOF", text + `data: {"choices":[{"delta":{},"finish_reason":"stop"}]}` + "\n\n", "end_turn", false},
		{"empty trailer before EOF", text + "data: {}\n\n", "", false},
		{"empty trailer before done", text + "data: {}\n\n" + done, "end_turn", false},
		{"bad frame", text + "data: not-json\n\n" + done, "", false},
		{"usage after bad frame", text + "data: not-json\n\n" + usage + done, "", false},
		{"incomplete tool", strings.Replace(tool, `"arguments":"{}"`, `"arguments":"{"`, 1) + done, "", true},
		{"upstream error", text + `data: {"error":{"message":"upstream failed","type":"server_error"}}` + "\n\n" + done, "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, recorder, resp, info := newResponsesChatTestContext(t, tc.body, true)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
			info.RelayFormat = types.RelayFormatClaude
			info.SetEstimatePromptTokens(11)
			_, apiErr := OaiStreamHandler(c, info, resp)
			require.Nil(t, apiErr)
			got := recorder.Body.String()
			assert.Equal(t, tc.wantError, strings.Contains(got, "event: error\n"))
			if tc.stopReason == "" {
				if strings.HasPrefix(tc.body, role) {
					assert.NotContains(t, got, "event: message_start\n")
				}
				assert.NotContains(t, got, "event: message_stop\n")
				assert.NotContains(t, got, "event: message_delta\n")
				if tc.wantError {
					assert.True(t, info.StreamStatus.ResponseFailed())
				}
				return
			}
			assert.Equal(t, 1, strings.Count(got, "event: message_start\n"))
			assert.Equal(t, 1, strings.Count(got, "event: content_block_stop\n"))
			assert.Equal(t, 1, strings.Count(got, "event: message_delta\n"))
			assert.Equal(t, 1, strings.Count(got, "event: message_stop\n"))
			requireOrderedSubstrings(t, got, "event: content_block_start\n", "event: content_block_delta\n", "event: content_block_stop\n", "event: message_delta\n", `"stop_reason":"`+tc.stopReason+`"`, "event: message_stop\n")
		})
	}
}

func TestOaiStreamHandlerClaudeUsageBetweenDeltas(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })
	body := strings.Join([]string{
		`data: {"id":"chat-1","model":"deepseek","choices":[{"delta":{"role":"assistant"}}],"usage":{"prompt_tokens":10}}`,
		`data: {"choices":[{"delta":{"content":"first"}}]}`,
		`data: {"choices":[],"usage":{"completion_tokens":2}}`,
		`data: {"choices":[{"delta":{"content":"second"},"finish_reason":"stop"}]}`,
		`data: {"choices":[],"usage":{"prompt_tokens":12,"prompt_cache_hit_tokens":5,"completion_tokens":4}}`,
		"data: [DONE]", "",
	}, "\n\n")
	c, recorder, resp, info := newResponsesChatTestContext(t, body, true)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
	info.RelayFormat = types.RelayFormatClaude
	info.ChannelType = constant.ChannelTypeDeepSeek
	usage, apiErr := OaiStreamHandler(c, info, resp)
	require.Nil(t, apiErr)
	require.NotNil(t, usage)
	assert.Equal(t, 12, usage.PromptTokens)
	assert.Equal(t, 4, usage.CompletionTokens)
	got := recorder.Body.String()
	assert.Equal(t, 1, strings.Count(got, "event: message_start\n"))
	assert.Equal(t, 1, strings.Count(got, "event: message_stop\n"))
	requireOrderedSubstrings(t, got, "event: message_start\n", `"text":"first"`, `"text":"second"`, "event: message_delta\n", "event: message_stop\n")
	start, tail, found := strings.Cut(got, "event: message_delta\n")
	require.True(t, found)
	assert.Contains(t, start, `"id":"chat-1"`)
	assert.Contains(t, start, `"model":"deepseek"`)
	assert.Contains(t, start, `"input_tokens":10`)
	assert.Contains(t, tail, `"input_tokens":7`)
	assert.Contains(t, tail, `"cache_read_input_tokens":5`)
	assert.Contains(t, tail, `"output_tokens":4`)
}
