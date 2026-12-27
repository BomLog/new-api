package model

import (
	"regexp"
	"slices"
	"strings"
)

var reModelParamCount = regexp.MustCompile(`(?i)(?:^|[-_/])(\d+(?:\.\d+)?[bm](?:-a\d+(?:\.\d+)?[bm])?)(?:$|[-_/])`)

// ExtractModelParameterCount extracts parameter size tokens like "235B-A22B" or
// "70B" from a model identifier.
func ExtractModelParameterCount(modelName string) string {
	m := reModelParamCount.FindStringSubmatch(modelName)
	if len(m) < 2 {
		return ""
	}
	return strings.ToUpper(m[1])
}

func matchesModelTokenPrefix(lower string, token string) bool {
	if lower == token {
		return true
	}
	for _, sep := range []string{"-", "_", "/"} {
		if strings.HasPrefix(lower, token+sep) || strings.Contains(lower, "/"+token+sep) || strings.HasSuffix(lower, "/"+token) {
			return true
		}
	}
	return false
}

type modelCalibrationProfile struct {
	matched        bool
	specs          ModelSpecs
	forbidCaps     []string
	requireCaps    []string
	forbidInMods   []string
	requireInMods  []string
	forbidOutMods  []string
	requireOutMods []string
	maxContext     int
	minContext     int
	maxOutput      int
}

func containsAnySubstr(s string, patterns ...string) bool {
	for _, p := range patterns {
		if strings.Contains(s, p) {
			return true
		}
	}
	return false
}

func resolveModelCalibrationProfile(modelName string) modelCalibrationProfile {
	trimmed := strings.TrimSpace(modelName)
	if trimmed == "" {
		return modelCalibrationProfile{}
	}
	lower := strings.ToLower(trimmed)
	paramCount := ExtractModelParameterCount(trimmed)

	// 1. Specialized non-chat modalities first so they never inherit chat caps.
	switch {
	case containsAnySubstr(lower, "embedding", "embed-", "voyage-") || strings.HasPrefix(lower, "bge-") && !strings.Contains(lower, "rerank") || strings.Contains(lower, "/bge-") && !strings.Contains(lower, "rerank"):
		ctxLen := 0
		switch {
		case containsAnySubstr(lower, "text-embedding-3", "text-embedding-ada"):
			ctxLen = 8191
		case strings.Contains(lower, "qwen3-embedding"):
			ctxLen = 32768
		case strings.Contains(lower, "bge-m3"):
			ctxLen = 8192
		}
		return modelCalibrationProfile{
			matched: true,
			specs: NormalizeModelSpecs(ModelSpecs{
				ContextLength:   ctxLen,
				ParameterCount:  paramCount,
				InputModalities: []string{"text"},
				Capabilities:    []string{"embeddings"},
			}),
			forbidCaps:    []string{"streaming", "system_prompt", "reasoning", "vision", "tools", "function_calling", "json_mode", "structured_output", "web_search", "code_interpreter"},
			requireCaps:   []string{"embeddings"},
			forbidOutMods: []string{"text", "image", "audio", "video"},
		}

	case strings.Contains(lower, "rerank"):
		return modelCalibrationProfile{
			matched: true,
			specs: NormalizeModelSpecs(ModelSpecs{
				ParameterCount:  paramCount,
				InputModalities: []string{"text"},
			}),
			forbidCaps:    []string{"streaming", "system_prompt", "reasoning", "vision", "tools", "function_calling", "json_mode", "structured_output", "web_search", "code_interpreter", "embeddings"},
			forbidOutMods: []string{"text", "image", "audio", "video"},
		}

	case containsAnySubstr(lower, "omni-moderation", "text-moderation"):
		inMods := []string{"text"}
		if strings.Contains(lower, "omni-moderation") {
			inMods = append(inMods, "image")
		}
		return modelCalibrationProfile{
			matched: true,
			specs: NormalizeModelSpecs(ModelSpecs{
				ParameterCount:  paramCount,
				InputModalities: inMods,
			}),
			forbidCaps:    []string{"streaming", "system_prompt", "reasoning", "tools", "function_calling", "web_search", "code_interpreter"},
			forbidOutMods: []string{"text", "image", "audio", "video"},
		}

	case strings.Contains(lower, "gemini") && containsAnySubstr(lower, "-image", "image-generation") || strings.Contains(lower, "nano-banana"):
		return modelCalibrationProfile{
			matched: true,
			specs: NormalizeModelSpecs(ModelSpecs{
				ContextLength:    32768,
				MaxOutputTokens:  8192,
				ParameterCount:   paramCount,
				InputModalities:  []string{"text", "image"},
				OutputModalities: []string{"text", "image"},
				Capabilities:     []string{"vision"},
			}),
			forbidCaps:     []string{"reasoning", "tools", "function_calling", "code_interpreter", "embeddings"},
			requireCaps:    []string{"vision"},
			requireInMods:  []string{"text", "image"},
			requireOutMods: []string{"image"},
		}

	case containsAnySubstr(lower, "dall-e", "dalle", "gpt-image", "imagen", "flux", "seedream", "cogview", "wanx", "midjourney", "ideogram", "recraft", "qwen-image") || strings.HasPrefix(lower, "mj_"):
		inMods := []string{"text"}
		if containsAnySubstr(lower, "gpt-image", "kontext", "seedream", "edit") {
			inMods = append(inMods, "image")
		}
		return modelCalibrationProfile{
			matched: true,
			specs: NormalizeModelSpecs(ModelSpecs{
				ParameterCount:   paramCount,
				InputModalities:  inMods,
				OutputModalities: []string{"image"},
			}),
			forbidCaps:     []string{"streaming", "system_prompt", "reasoning", "tools", "function_calling", "json_mode", "structured_output", "web_search", "code_interpreter", "embeddings"},
			requireOutMods: []string{"image"},
		}

	case containsAnySubstr(lower, "whisper", "transcribe", "sensevoice", "fun-asr"):
		return modelCalibrationProfile{
			matched: true,
			specs: NormalizeModelSpecs(ModelSpecs{
				ParameterCount:   paramCount,
				InputModalities:  []string{"audio"},
				OutputModalities: []string{"text"},
			}),
			forbidCaps:     []string{"reasoning", "vision", "tools", "function_calling", "web_search", "code_interpreter", "embeddings"},
			requireInMods:  []string{"audio"},
			requireOutMods: []string{"text"},
		}

	case containsAnySubstr(lower, "tts-", "cosyvoice", "kokoro", "orpheus") || strings.HasPrefix(lower, "tts") || strings.Contains(lower, "/tts"):
		return modelCalibrationProfile{
			matched: true,
			specs: NormalizeModelSpecs(ModelSpecs{
				ParameterCount:   paramCount,
				InputModalities:  []string{"text"},
				OutputModalities: []string{"audio"},
			}),
			forbidCaps:     []string{"reasoning", "vision", "tools", "function_calling", "web_search", "code_interpreter", "embeddings"},
			requireInMods:  []string{"text"},
			requireOutMods: []string{"audio"},
		}

	case containsAnySubstr(lower, "sora", "veo", "kling", "seedance", "cogvideo", "wan2", "vidu", "hailuo"):
		return modelCalibrationProfile{
			matched: true,
			specs: NormalizeModelSpecs(ModelSpecs{
				ParameterCount:   paramCount,
				InputModalities:  []string{"text", "image"},
				OutputModalities: []string{"video"},
			}),
			forbidCaps:     []string{"streaming", "system_prompt", "reasoning", "tools", "function_calling", "web_search", "code_interpreter", "embeddings"},
			requireOutMods: []string{"video"},
		}
	}

	// 2. Conversational & reasoning LLM families.
	baseCaps := []string{"streaming", "system_prompt"}
	profile := modelCalibrationProfile{
		specs: ModelSpecs{
			ParameterCount:   paramCount,
			InputModalities:  []string{"text"},
			OutputModalities: []string{"text"},
			Capabilities:     slices.Clone(baseCaps),
		},
	}

	hasExplicitThinking := containsAnySubstr(lower, "thinking", "reason", "-r1")
	hasExplicitNonThinking := containsAnySubstr(lower, "non-reasoning", "no-thinking", "-instruct")
	hasExplicitVision := containsAnySubstr(lower, "-vl", "vision", "pixtral", "qvq", "omni")

	switch {
	// ======================== Anthropic Claude ========================
	case containsAnySubstr(lower, "claude-opus-4-7", "claude-opus-4.7", "claude-opus-4-6", "claude-opus-4.6"):
		profile.matched = true
		profile.specs.ContextLength = 1000000
		profile.specs.MaxOutputTokens = 128000
		profile.specs.InputModalities = []string{"text", "image", "file"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "caching", "structured_output", "json_mode")
		profile.requireCaps = []string{"vision", "reasoning", "function_calling", "tools", "caching", "structured_output"}
		profile.requireInMods = []string{"text", "image", "file"}

	case containsAnySubstr(lower, "claude-sonnet-4-6", "claude-sonnet-4.6"):
		profile.matched = true
		profile.specs.ContextLength = 1000000
		profile.specs.MaxOutputTokens = 64000
		profile.specs.InputModalities = []string{"text", "image", "file"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "caching", "structured_output", "json_mode")
		profile.requireCaps = []string{"vision", "reasoning", "function_calling", "tools", "caching", "structured_output"}
		profile.requireInMods = []string{"text", "image", "file"}

	case containsAnySubstr(lower, "claude-haiku-4-5", "claude-haiku-4.5", "claude-sonnet-4-5", "claude-sonnet-4.5", "claude-opus-4-5", "claude-opus-4.5"):
		profile.matched = true
		profile.specs.ContextLength = 200000
		profile.specs.MaxOutputTokens = 64000
		profile.specs.InputModalities = []string{"text", "image", "file"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "caching", "structured_output", "json_mode")
		profile.requireCaps = []string{"vision", "reasoning", "function_calling", "tools", "caching", "structured_output"}
		profile.requireInMods = []string{"text", "image", "file"}

	case containsAnySubstr(lower, "claude-opus-4-1", "claude-opus-4.1", "claude-opus-4", "claude-sonnet-4", "claude-4"):
		profile.matched = true
		profile.specs.ContextLength = 200000
		profile.specs.MaxOutputTokens = 64000
		if strings.Contains(lower, "opus-4") {
			profile.specs.MaxOutputTokens = 32000
		}
		profile.specs.InputModalities = []string{"text", "image", "file"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "caching", "structured_output", "json_mode")
		profile.requireCaps = []string{"vision", "reasoning", "function_calling", "tools", "caching"}
		profile.requireInMods = []string{"text", "image", "file"}

	case containsAnySubstr(lower, "claude-3-7", "claude-3.7"):
		profile.matched = true
		profile.specs.ContextLength = 200000
		profile.specs.MaxOutputTokens = 64000
		profile.specs.InputModalities = []string{"text", "image", "file"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "caching")
		profile.requireCaps = []string{"vision", "reasoning", "function_calling", "tools", "caching"}
		profile.requireInMods = []string{"text", "image", "file"}

	case containsAnySubstr(lower, "claude-3-5-haiku", "claude-3.5-haiku"):
		profile.matched = true
		profile.specs.ContextLength = 200000
		profile.specs.MaxOutputTokens = 8192
		profile.specs.InputModalities = []string{"text"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "caching")
		profile.forbidCaps = []string{"reasoning", "vision"}
		profile.forbidInMods = []string{"image"}
		profile.requireCaps = []string{"function_calling", "tools", "caching"}

	case containsAnySubstr(lower, "claude-3-5", "claude-3.5", "claude-haiku-4"):
		profile.matched = true
		profile.specs.ContextLength = 200000
		profile.specs.MaxOutputTokens = 8192
		profile.specs.InputModalities = []string{"text", "image", "file"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "caching")
		if !hasExplicitThinking {
			profile.forbidCaps = []string{"reasoning"}
		}
		profile.requireCaps = []string{"vision", "function_calling", "tools", "caching"}

	case strings.Contains(lower, "claude"):
		profile.matched = true
		profile.specs.ContextLength = 200000
		profile.specs.MaxOutputTokens = 4096
		profile.specs.InputModalities = []string{"text", "image"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools")
		if !hasExplicitThinking {
			profile.forbidCaps = []string{"reasoning"}
		}

	// ======================== OpenAI GPT & o-series ========================
	case strings.Contains(lower, "gpt-5") && strings.Contains(lower, "-chat"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 16384
		profile.specs.InputModalities = []string{"text", "image", "file"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "structured_output", "json_mode", "caching")
		profile.forbidCaps = []string{"reasoning"}
		profile.requireCaps = []string{"vision", "function_calling", "tools", "structured_output", "caching"}

	case strings.Contains(lower, "gpt-5"):
		profile.matched = true
		profile.specs.ContextLength = 400000
		if containsAnySubstr(lower, "gpt-5.4", "gpt-5-4") {
			profile.specs.ContextLength = 1050000
		}
		profile.specs.MaxOutputTokens = 128000
		profile.specs.InputModalities = []string{"text", "image", "file"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "structured_output", "json_mode", "caching", "web_search", "code_interpreter")
		profile.requireCaps = []string{"vision", "reasoning", "function_calling", "tools", "structured_output", "caching"}
		profile.requireInMods = []string{"text", "image", "file"}

	case containsAnySubstr(lower, "gpt-4.1", "gpt-4-1"):
		profile.matched = true
		profile.specs.ContextLength = 1047576
		profile.specs.MaxOutputTokens = 32768
		profile.specs.InputModalities = []string{"text", "image", "file"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "structured_output", "json_mode", "caching")
		profile.forbidCaps = []string{"reasoning"}
		profile.requireCaps = []string{"vision", "function_calling", "tools", "structured_output", "caching"}

	case strings.Contains(lower, "gpt-4o") && containsAnySubstr(lower, "audio", "realtime"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 16384
		profile.specs.InputModalities = []string{"text", "audio"}
		profile.specs.OutputModalities = []string{"text", "audio"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "caching")
		profile.forbidCaps = []string{"reasoning", "vision"}
		profile.forbidInMods = []string{"image"}
		profile.requireInMods = []string{"text", "audio"}
		profile.requireOutMods = []string{"text", "audio"}

	case strings.Contains(lower, "gpt-4o") && strings.Contains(lower, "search"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 16384
		profile.specs.InputModalities = []string{"text"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "web_search", "structured_output", "json_mode")
		profile.forbidCaps = []string{"reasoning", "vision", "tools", "function_calling"}
		profile.forbidInMods = []string{"image"}
		profile.requireCaps = []string{"web_search"}

	case strings.Contains(lower, "gpt-4o"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 16384
		profile.specs.InputModalities = []string{"text", "image"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "structured_output", "json_mode", "caching")
		profile.forbidCaps = []string{"reasoning"}
		profile.requireCaps = []string{"vision", "function_calling", "tools", "structured_output", "caching"}

	case containsAnySubstr(lower, "o1-mini", "o1-preview"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 65536
		if strings.Contains(lower, "preview") {
			profile.specs.MaxOutputTokens = 32768
		}
		profile.specs.InputModalities = []string{"text"}
		profile.specs.Capabilities = []string{"streaming", "reasoning"}
		profile.forbidCaps = []string{"vision", "function_calling", "tools", "structured_output", "system_prompt"}
		profile.forbidInMods = []string{"image", "file", "audio", "video"}
		profile.requireCaps = []string{"reasoning"}

	case strings.Contains(lower, "o3-mini"):
		profile.matched = true
		profile.specs.ContextLength = 200000
		profile.specs.MaxOutputTokens = 100000
		profile.specs.InputModalities = []string{"text"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning", "function_calling", "tools", "structured_output", "json_mode", "caching")
		profile.forbidCaps = []string{"vision"}
		profile.forbidInMods = []string{"image", "file", "audio", "video"}
		profile.requireCaps = []string{"reasoning", "function_calling", "tools", "structured_output"}

	case matchesModelTokenPrefix(lower, "o1") || matchesModelTokenPrefix(lower, "o3") || matchesModelTokenPrefix(lower, "o4"):
		profile.matched = true
		profile.specs.ContextLength = 200000
		profile.specs.MaxOutputTokens = 100000
		profile.specs.InputModalities = []string{"text", "image", "file"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "structured_output", "json_mode", "caching")
		profile.requireCaps = []string{"reasoning", "vision", "function_calling", "tools", "structured_output"}

	case strings.Contains(lower, "gpt-4"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 4096
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "json_mode")
		profile.forbidCaps = []string{"reasoning"}
		if containsAnySubstr(lower, "turbo", "vision") {
			profile.specs.InputModalities = []string{"text", "image"}
			profile.specs.Capabilities = append(profile.specs.Capabilities, "vision")
		} else {
			profile.forbidCaps = append(profile.forbidCaps, "vision")
			profile.forbidInMods = []string{"image"}
		}

	case strings.Contains(lower, "gpt-3.5"):
		profile.matched = true
		profile.specs.ContextLength = 16385
		profile.specs.MaxOutputTokens = 4096
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "json_mode")
		profile.forbidCaps = []string{"reasoning", "vision"}
		profile.forbidInMods = []string{"image", "file", "audio", "video"}

	// ======================== Google Gemini ========================
	case containsAnySubstr(lower, "gemini-3", "gemini-2.5", "gemini-2-5"):
		profile.matched = true
		profile.specs.ContextLength = 1048576
		profile.specs.MaxOutputTokens = 65536
		profile.specs.InputModalities = []string{"text", "image", "audio", "video", "file"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "structured_output", "json_mode", "caching", "web_search", "code_interpreter")
		profile.requireCaps = []string{"vision", "reasoning", "function_calling", "tools", "structured_output", "caching", "web_search", "code_interpreter"}
		profile.requireInMods = []string{"text", "image", "audio", "video", "file"}
		profile.minContext = 1048576

	case containsAnySubstr(lower, "gemini-2.0-flash-thinking", "gemini-2-0-flash-thinking"):
		profile.matched = true
		profile.specs.ContextLength = 1048576
		profile.specs.MaxOutputTokens = 65536
		profile.specs.InputModalities = []string{"text", "image", "audio", "video", "file"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "reasoning", "code_interpreter")
		profile.requireCaps = []string{"vision", "reasoning"}

	case containsAnySubstr(lower, "gemini-2.0", "gemini-2-0", "gemini-1.5", "gemini-1-5"):
		profile.matched = true
		profile.specs.ContextLength = 1048576
		profile.specs.MaxOutputTokens = 8192
		profile.specs.InputModalities = []string{"text", "image", "audio", "video", "file"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "structured_output", "json_mode", "caching", "web_search", "code_interpreter")
		profile.forbidCaps = []string{"reasoning"}
		profile.requireCaps = []string{"vision", "function_calling", "tools", "structured_output", "caching", "web_search"}
		profile.minContext = 1048576

	case strings.Contains(lower, "gemini"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 8192
		profile.specs.InputModalities = []string{"text", "image"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools")

	// ======================== DeepSeek ========================
	case containsAnySubstr(lower, "deepseek-reasoner", "deepseek-r1", "deepseek-v3.2-speciale", "deepseek-v3-2-speciale"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 65536
		profile.specs.InputModalities = []string{"text"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning", "caching")
		// DeepSeek Reasoner (V3.1/V3.2 thinking) and R1-0528 support tools & JSON mode.
		if strings.Contains(lower, "deepseek-reasoner") || strings.Contains(lower, "0528") || strings.Contains(lower, "v3.2") || strings.Contains(lower, "v3-2") {
			profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "json_mode")
			profile.requireCaps = []string{"reasoning", "function_calling", "tools", "json_mode", "caching"}
		} else {
			profile.requireCaps = []string{"reasoning", "caching"}
		}
		profile.forbidCaps = []string{"vision"}
		profile.forbidInMods = []string{"image", "audio", "video", "file"}
		profile.maxContext = 262144
		profile.maxOutput = 65536

	case strings.Contains(lower, "deepseek"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 8192
		profile.specs.InputModalities = []string{"text"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "json_mode", "caching")
		if !hasExplicitThinking {
			profile.forbidCaps = []string{"reasoning", "vision"}
		} else {
			profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning")
			profile.forbidCaps = []string{"vision"}
		}
		profile.forbidInMods = []string{"image", "audio", "video", "file"}
		profile.requireCaps = []string{"function_calling", "tools", "json_mode", "caching"}
		profile.maxContext = 262144
		profile.maxOutput = 65536

	// ======================== Alibaba Qwen ========================
	case strings.Contains(lower, "qvq"):
		profile.matched = true
		profile.specs.ContextLength = 131072
		profile.specs.MaxOutputTokens = 32768
		profile.specs.InputModalities = []string{"text", "image"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning", "vision")
		profile.requireCaps = []string{"reasoning", "vision"}
		profile.requireInMods = []string{"text", "image"}

	case strings.Contains(lower, "qwq"):
		profile.matched = true
		profile.specs.ContextLength = 131072
		profile.specs.MaxOutputTokens = 32768
		profile.specs.InputModalities = []string{"text"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning", "function_calling", "tools")
		profile.forbidCaps = []string{"vision"}
		profile.forbidInMods = []string{"image"}
		profile.requireCaps = []string{"reasoning"}

	case containsAnySubstr(lower, "qwen3-coder", "qwen-3-coder", "qwen2.5-coder", "qwen2-5-coder"):
		profile.matched = true
		profile.specs.ContextLength = 262144
		profile.specs.MaxOutputTokens = 65536
		if containsAnySubstr(lower, "2.5", "2-5") {
			profile.specs.ContextLength = 131072
			profile.specs.MaxOutputTokens = 8192
		}
		profile.specs.InputModalities = []string{"text"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "json_mode", "caching")
		profile.forbidCaps = []string{"reasoning", "vision"}
		profile.forbidInMods = []string{"image", "audio", "video"}
		profile.requireCaps = []string{"function_calling", "tools"}

	case containsAnySubstr(lower, "qwen3.5", "qwen3-5", "qwen-3.5"):
		profile.matched = true
		profile.specs.ContextLength = 262144
		profile.specs.MaxOutputTokens = 65536
		profile.specs.InputModalities = []string{"text", "image", "video"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "structured_output", "json_mode", "caching")
		if !hasExplicitNonThinking {
			profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning")
			profile.requireCaps = []string{"vision", "reasoning", "function_calling", "tools"}
		} else {
			profile.forbidCaps = []string{"reasoning"}
			profile.requireCaps = []string{"vision", "function_calling", "tools"}
		}

	case containsAnySubstr(lower, "qwen3", "qwen-3"):
		profile.matched = true
		profile.specs.ContextLength = 131072
		profile.specs.MaxOutputTokens = 32768
		if containsAnySubstr(lower, "qwen3-max", "qwen3-plus", "qwen3-flash", "2507") {
			profile.specs.ContextLength = 262144
		}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "structured_output", "json_mode", "caching")
		if hasExplicitVision {
			profile.specs.InputModalities = []string{"text", "image", "video"}
			profile.specs.Capabilities = append(profile.specs.Capabilities, "vision")
			profile.requireCaps = append(profile.requireCaps, "vision")
		} else {
			profile.forbidCaps = append(profile.forbidCaps, "vision")
			profile.forbidInMods = []string{"image"}
		}
		if hasExplicitNonThinking && !hasExplicitThinking {
			profile.forbidCaps = append(profile.forbidCaps, "reasoning")
		} else {
			profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning")
			profile.requireCaps = append(profile.requireCaps, "reasoning")
		}
		profile.requireCaps = append(profile.requireCaps, "function_calling", "tools")

	case strings.Contains(lower, "qwen"):
		profile.matched = true
		profile.specs.ContextLength = 131072
		if containsAnySubstr(lower, "qwen-long", "qwen-turbo") {
			profile.specs.ContextLength = 1000000
		}
		profile.specs.MaxOutputTokens = 8192
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "structured_output", "json_mode", "caching")
		if hasExplicitVision {
			profile.specs.InputModalities = []string{"text", "image"}
			profile.specs.Capabilities = append(profile.specs.Capabilities, "vision")
			profile.requireCaps = append(profile.requireCaps, "vision")
		} else {
			profile.forbidCaps = append(profile.forbidCaps, "vision")
			profile.forbidInMods = []string{"image"}
		}
		if !hasExplicitThinking {
			profile.forbidCaps = append(profile.forbidCaps, "reasoning")
		} else {
			profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning")
		}
		profile.requireCaps = append(profile.requireCaps, "function_calling", "tools")

	// ======================== xAI Grok ========================
	case strings.Contains(lower, "grok-4"):
		profile.matched = true
		profile.specs.ContextLength = 256000
		if strings.Contains(lower, "fast") {
			profile.specs.ContextLength = 2000000
		}
		profile.specs.MaxOutputTokens = 65536
		profile.specs.InputModalities = []string{"text", "image"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "structured_output", "json_mode", "caching", "web_search")
		if hasExplicitNonThinking {
			profile.forbidCaps = []string{"reasoning"}
			profile.requireCaps = []string{"vision", "function_calling", "tools", "web_search"}
		} else {
			profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning")
			profile.requireCaps = []string{"vision", "reasoning", "function_calling", "tools", "web_search"}
		}

	case strings.Contains(lower, "grok-3-mini"):
		profile.matched = true
		profile.specs.ContextLength = 131072
		profile.specs.MaxOutputTokens = 32768
		profile.specs.InputModalities = []string{"text"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning", "function_calling", "tools", "structured_output", "json_mode", "caching")
		profile.forbidCaps = []string{"vision"}
		profile.forbidInMods = []string{"image"}
		profile.requireCaps = []string{"reasoning", "function_calling", "tools"}

	case strings.Contains(lower, "grok-3"):
		profile.matched = true
		profile.specs.ContextLength = 131072
		profile.specs.MaxOutputTokens = 32768
		profile.specs.InputModalities = []string{"text"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "structured_output", "json_mode", "caching", "web_search")
		profile.forbidCaps = []string{"reasoning", "vision"}
		profile.forbidInMods = []string{"image"}
		profile.requireCaps = []string{"function_calling", "tools", "web_search"}

	case strings.Contains(lower, "grok"):
		profile.matched = true
		profile.specs.ContextLength = 131072
		profile.specs.MaxOutputTokens = 8192
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools")
		if hasExplicitVision {
			profile.specs.InputModalities = []string{"text", "image"}
			profile.specs.Capabilities = append(profile.specs.Capabilities, "vision")
		} else {
			profile.forbidCaps = []string{"vision", "reasoning"}
			profile.forbidInMods = []string{"image"}
		}

	// ======================== Zhipu GLM ========================
	case containsAnySubstr(lower, "glm-5", "glm-4.7", "glm-4-7", "glm-4.6", "glm-4-6", "glm-4.5", "glm-4-5"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		if containsAnySubstr(lower, "glm-5", "glm-4.7", "glm-4-7", "glm-4.6", "glm-4-6") {
			profile.specs.ContextLength = 200000
		}
		profile.specs.MaxOutputTokens = 65536
		profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning", "function_calling", "tools", "structured_output", "json_mode", "caching")
		if containsAnySubstr(lower, "4.5v", "4-5v", "4.6v", "4-6v", "4.7v", "4-7v", "5v", "vision", "-v") {
			profile.specs.InputModalities = []string{"text", "image", "video"}
			profile.specs.Capabilities = append(profile.specs.Capabilities, "vision")
			profile.requireCaps = []string{"vision", "reasoning", "function_calling", "tools"}
		} else {
			profile.forbidCaps = []string{"vision"}
			profile.forbidInMods = []string{"image"}
			profile.requireCaps = []string{"reasoning", "function_calling", "tools"}
		}

	case strings.Contains(lower, "glm-z1"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 32768
		profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning")
		profile.forbidCaps = []string{"vision"}
		profile.forbidInMods = []string{"image"}

	case strings.Contains(lower, "glm-4v") || strings.Contains(lower, "glm-4.1v"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 8192
		profile.specs.InputModalities = []string{"text", "image", "video"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools")
		if !strings.Contains(lower, "4.1v") {
			profile.forbidCaps = []string{"reasoning"}
		}

	case strings.Contains(lower, "glm-4"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 8192
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "json_mode")
		profile.forbidCaps = []string{"reasoning", "vision"}
		profile.forbidInMods = []string{"image"}

	// ======================== Moonshot Kimi ========================
	case containsAnySubstr(lower, "kimi-k2.5", "kimi-k2-5"):
		profile.matched = true
		profile.specs.ContextLength = 262144
		profile.specs.MaxOutputTokens = 65536
		profile.specs.InputModalities = []string{"text", "image", "video"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "reasoning", "function_calling", "tools", "structured_output", "json_mode", "caching")
		profile.requireCaps = []string{"vision", "reasoning", "function_calling", "tools", "caching"}

	case strings.Contains(lower, "kimi-k2") && hasExplicitThinking:
		profile.matched = true
		profile.specs.ContextLength = 262144
		profile.specs.MaxOutputTokens = 65536
		profile.specs.InputModalities = []string{"text"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning", "function_calling", "tools", "json_mode", "caching")
		profile.forbidCaps = []string{"vision"}
		profile.forbidInMods = []string{"image"}
		profile.requireCaps = []string{"reasoning", "function_calling", "tools", "caching"}

	case strings.Contains(lower, "kimi-k2"):
		profile.matched = true
		profile.specs.ContextLength = 262144
		profile.specs.MaxOutputTokens = 32768
		profile.specs.InputModalities = []string{"text"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "json_mode", "caching")
		profile.forbidCaps = []string{"reasoning", "vision"}
		profile.forbidInMods = []string{"image"}
		profile.requireCaps = []string{"function_calling", "tools", "caching"}

	case containsAnySubstr(lower, "kimi", "moonshot"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 16384
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "json_mode")

	// ======================== MiniMax ========================
	case containsAnySubstr(lower, "minimax-m1", "minimax-m2"):
		profile.matched = true
		profile.specs.ContextLength = 204800
		if strings.Contains(lower, "minimax-m1") {
			profile.specs.ContextLength = 1000000
		}
		profile.specs.MaxOutputTokens = 65536
		profile.specs.InputModalities = []string{"text"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning", "function_calling", "tools", "json_mode", "caching")
		profile.forbidCaps = []string{"vision"}
		profile.forbidInMods = []string{"image"}
		profile.requireCaps = []string{"reasoning", "function_calling", "tools"}

	// ======================== Volcengine Doubao Seed ========================
	case containsAnySubstr(lower, "doubao-seed-1.6", "doubao-seed-1-6", "doubao-seed-1.8", "doubao-seed-1-8", "doubao-seed-2"):
		profile.matched = true
		profile.specs.ContextLength = 256000
		profile.specs.MaxOutputTokens = 32768
		profile.specs.InputModalities = []string{"text", "image", "video"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "reasoning", "function_calling", "tools", "structured_output", "json_mode", "caching")
		profile.requireCaps = []string{"vision", "reasoning", "function_calling", "tools"}

	// ======================== Meta Llama ========================
	case containsAnySubstr(lower, "llama-4", "llama4"):
		profile.matched = true
		profile.specs.ContextLength = 1048576
		profile.specs.MaxOutputTokens = 16384
		profile.specs.InputModalities = []string{"text", "image"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "json_mode")
		profile.forbidCaps = []string{"reasoning"}
		profile.requireCaps = []string{"vision", "function_calling", "tools"}

	case containsAnySubstr(lower, "llama-3", "llama3"):
		profile.matched = true
		profile.specs.ContextLength = 131072
		profile.specs.MaxOutputTokens = 8192
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools")
		profile.forbidCaps = []string{"reasoning"}
		if hasExplicitVision {
			profile.specs.InputModalities = []string{"text", "image"}
			profile.specs.Capabilities = append(profile.specs.Capabilities, "vision")
		} else {
			profile.forbidCaps = append(profile.forbidCaps, "vision")
			profile.forbidInMods = []string{"image"}
		}

	// ======================== Perplexity Sonar ========================
	case strings.Contains(lower, "sonar"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 8192
		profile.specs.Capabilities = append(profile.specs.Capabilities, "web_search")
		profile.requireCaps = []string{"web_search"}
		if containsAnySubstr(lower, "reasoning", "deep-research") {
			profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning")
			profile.requireCaps = append(profile.requireCaps, "reasoning")
		} else {
			profile.forbidCaps = []string{"reasoning"}
		}

	// ======================== Mistral ========================
	case strings.Contains(lower, "magistral"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 32768
		profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning", "function_calling", "tools")
		profile.requireCaps = []string{"reasoning", "function_calling", "tools"}

	case containsAnySubstr(lower, "codestral", "devstral"):
		profile.matched = true
		profile.specs.ContextLength = 256000
		profile.specs.MaxOutputTokens = 16384
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools", "json_mode")
		profile.forbidCaps = []string{"vision", "reasoning"}
		profile.forbidInMods = []string{"image"}

	case containsAnySubstr(lower, "mistral-medium-3", "mistral-small-3.1", "mistral-small-3.2", "pixtral"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 16384
		profile.specs.InputModalities = []string{"text", "image"}
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision", "function_calling", "tools", "structured_output", "json_mode")
		profile.forbidCaps = []string{"reasoning"}

	case containsAnySubstr(lower, "doubao", "minimax", "mistral", "command"):
		profile.matched = true
		profile.specs.ContextLength = 128000
		profile.specs.MaxOutputTokens = 8192
		profile.specs.Capabilities = append(profile.specs.Capabilities, "function_calling", "tools")
	}

	// Generic explicit suffix signals (only when not contradicted by family rules).
	if hasExplicitThinking && !slices.Contains(profile.forbidCaps, "reasoning") {
		profile.specs.Capabilities = append(profile.specs.Capabilities, "reasoning")
	}
	if hasExplicitVision && !slices.Contains(profile.forbidCaps, "vision") {
		profile.specs.InputModalities = append(profile.specs.InputModalities, "image")
		profile.specs.Capabilities = append(profile.specs.Capabilities, "vision")
	}
	if strings.Contains(lower, "search") && !slices.Contains(profile.forbidCaps, "web_search") {
		profile.specs.Capabilities = append(profile.specs.Capabilities, "web_search")
	}

	profile.specs = NormalizeModelSpecs(profile.specs)
	return profile
}

// InferDefaultModelSpecs infers calibrated technical specs and capability tags
// directly from the model name for known current model families.
func InferDefaultModelSpecs(modelName string) ModelSpecs {
	p := resolveModelCalibrationProfile(modelName)
	if !p.matched && p.specs.ContextLength == 0 && p.specs.ParameterCount == "" && len(p.specs.Capabilities) <= 2 {
		return ModelSpecs{}
	}
	return p.specs
}

// CalibrateModelSpecs reconciles persisted or upstream-fetched ModelSpecs
// against calibrated ground-truth family invariants: removing impossible
// capabilities/modalities (such as vision on o3-mini or reasoning on
// deepseek-chat), filling missing core capabilities, and clamping corrupted
// context/output outliers from noisy third-party catalogs.
func CalibrateModelSpecs(modelName string, raw ModelSpecs) ModelSpecs {
	norm := NormalizeModelSpecs(raw)
	profile := resolveModelCalibrationProfile(modelName)
	if !profile.matched {
		return norm
	}
	if norm.IsEmpty() {
		return profile.specs
	}

	out := MergeModelSpecs(norm, profile.specs, true)

	// Clamp obviously corrupted context/output outliers from third-party catalogs.
	if profile.maxContext > 0 && out.ContextLength > profile.maxContext && profile.specs.ContextLength > 0 {
		out.ContextLength = profile.specs.ContextLength
	}
	if profile.minContext > 0 && out.ContextLength > 0 && out.ContextLength < profile.minContext {
		out.ContextLength = profile.minContext
	}
	if profile.maxOutput > 0 && out.MaxOutputTokens > profile.maxOutput && profile.specs.MaxOutputTokens > 0 {
		out.MaxOutputTokens = profile.specs.MaxOutputTokens
	}

	// Enforce capability invariants.
	caps := filterOutSlice(out.Capabilities, profile.forbidCaps)
	caps = append(caps, profile.requireCaps...)
	out.Capabilities = caps

	inMods := filterOutSlice(out.InputModalities, profile.forbidInMods)
	inMods = append(inMods, profile.requireInMods...)
	out.InputModalities = inMods

	outMods := filterOutSlice(out.OutputModalities, profile.forbidOutMods)
	outMods = append(outMods, profile.requireOutMods...)
	out.OutputModalities = outMods

	// Keep vision capability and image input modality consistent for chat models.
	if slices.Contains(profile.forbidCaps, "vision") {
		out.InputModalities = filterOutSlice(out.InputModalities, []string{"image"})
	}
	if slices.Contains(out.Capabilities, "vision") && !slices.Contains(out.InputModalities, "image") {
		out.InputModalities = append(out.InputModalities, "image")
	}

	return NormalizeModelSpecs(out)
}

func filterOutSlice(items []string, forbidden []string) []string {
	if len(items) == 0 || len(forbidden) == 0 {
		return slices.Clone(items)
	}
	out := make([]string, 0, len(items))
	for _, item := range items {
		if slices.Contains(forbidden, item) {
			continue
		}
		out = append(out, item)
	}
	return out
}

// CalibrateModelTags removes stale free-text capability tags (such as "视觉"
// on a text-only model like o3-mini or "推理" on a non-reasoning model like
// deepseek-chat) that directly contradict the model's calibrated capabilities.
func CalibrateModelTags(rawTags string, specs ModelSpecs) string {
	trimmed := strings.TrimSpace(rawTags)
	if trimmed == "" || specs.IsEmpty() {
		return trimmed
	}
	hasVision := slices.Contains(specs.Capabilities, "vision") || slices.Contains(specs.InputModalities, "image")
	hasReasoning := slices.Contains(specs.Capabilities, "reasoning")
	hasTools := slices.Contains(specs.Capabilities, "tools") || slices.Contains(specs.Capabilities, "function_calling")
	hasAudio := slices.Contains(specs.InputModalities, "audio") || slices.Contains(specs.OutputModalities, "audio")
	hasFile := slices.Contains(specs.InputModalities, "file")

	parts := strings.Split(trimmed, ",")
	kept := make([]string, 0, len(parts))
	for _, part := range parts {
		tag := strings.TrimSpace(part)
		if tag == "" {
			continue
		}
		lower := strings.ToLower(tag)
		switch lower {
		case "视觉", "vision", "多模态", "multimodal", "ビジョン":
			if !hasVision {
				continue
			}
		case "推理", "深度推理", "reasoning", "推論":
			if !hasReasoning {
				continue
			}
		case "工具", "工具调用", "tools", "function calling", "ツール呼出":
			if !hasTools {
				continue
			}
		case "音频", "audio":
			if !hasAudio {
				continue
			}
		case "文件", "file", "pdf":
			if !hasFile {
				continue
			}
		}
		kept = append(kept, tag)
	}
	return strings.Join(kept, ",")
}
