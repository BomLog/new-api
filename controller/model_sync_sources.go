package controller

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

const (
	syncSourceAuto       = "auto"
	syncSourceOfficial   = "official"
	syncSourceModelsDev  = "models_dev"
	syncSourceOpenRouter = "openrouter"
	syncSourceLiteLLM    = "litellm"
	syncSourceLocal      = "local"
)

func normalizeSyncSource(raw string, defaultSource string) (string, bool) {
	v := strings.ToLower(strings.TrimSpace(raw))
	if v == "" {
		v = defaultSource
	}
	switch v {
	case syncSourceAuto, syncSourceOfficial, syncSourceModelsDev, syncSourceOpenRouter, syncSourceLiteLLM, syncSourceLocal:
		return v, true
	default:
		return "", false
	}
}

func getModelsDevURL() string {
	return common.GetEnvOrDefaultString("SYNC_MODELS_DEV_URL", "https://models.dev/api.json")
}

func getOpenRouterURL() string {
	return common.GetEnvOrDefaultString("SYNC_OPENROUTER_URL", "https://openrouter.ai/api/v1/models")
}

func getLiteLLMURL() string {
	return common.GetEnvOrDefaultString("SYNC_LITELLM_URL", "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json")
}

type metadataSourceStatus struct {
	Source string `json:"source"`
	Status string `json:"status"` // "ok" | "error"
	Count  int    `json:"count"`
	Error  string `json:"error,omitempty"`
}

type sourcedMetadataEntry struct {
	Values model.MetadataValues
	Source string
}

type metadataCatalog struct {
	Source        metadataSyncSource
	Models        map[string]sourcedMetadataEntry
	Vendors       map[string]model.Vendor
	LowerIndex    map[string]string
	FuzzyIndex    map[string]string
	FuzzyEnabled  bool
	LocalFallback bool
	Locale        string
}

type flexibleInt int

func (f *flexibleInt) UnmarshalJSON(data []byte) error {
	trimmed := strings.TrimSpace(string(data))
	if trimmed == "" || trimmed == "null" {
		*f = 0
		return nil
	}
	var i int
	if err := common.Unmarshal(data, &i); err == nil {
		*f = flexibleInt(i)
		return nil
	}
	var fl float64
	if err := common.Unmarshal(data, &fl); err == nil {
		*f = flexibleInt(int(fl))
		return nil
	}
	var s string
	if err := common.Unmarshal(data, &s); err == nil {
		if parsed, err2 := strconv.Atoi(strings.TrimSpace(s)); err2 == nil {
			*f = flexibleInt(parsed)
			return nil
		}
	}
	*f = 0
	return nil
}

// fetchRawBytes fetches a URL with ETag caching, bounded size, and retry/backoff.
func fetchRawBytes(ctx context.Context, url string, maxMB int) ([]byte, error) {
	var lastErr error
	attempts := max(common.GetEnvOrDefault("SYNC_HTTP_RETRY", 3), 1)
	baseDelay := 200 * time.Millisecond
	configuredMaxMB := common.GetEnvOrDefault("SYNC_HTTP_MAX_MB", maxMB)
	limitMB := max(configuredMaxMB, maxMB)
	maxBytes := int64(limitMB) << 20

	for attempt := range attempts {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Accept", "application/json")
		cacheMutex.RLock()
		if et := etagCache[url]; et != "" {
			req.Header.Set("If-None-Match", et)
		}
		cacheMutex.RUnlock()

		resp, err := getHTTPClient().Do(req)
		if err != nil {
			lastErr = err
		} else {
			var body []byte
			var readErr error
			switch resp.StatusCode {
			case http.StatusOK:
				limited := io.LimitReader(resp.Body, maxBytes+1)
				buf, rerr := io.ReadAll(limited)
				if rerr != nil {
					readErr = rerr
				} else if int64(len(buf)) > maxBytes {
					readErr = errors.New("upstream metadata exceeds size limit")
				} else {
					cacheMutex.Lock()
					if et := resp.Header.Get("ETag"); et != "" {
						etagCache[url] = et
					}
					bodyCache[url] = buf
					cacheMutex.Unlock()
					body = buf
				}
			case http.StatusNotModified:
				cacheMutex.RLock()
				cached := bodyCache[url]
				cacheMutex.RUnlock()
				if len(cached) == 0 {
					readErr = errors.New("cache miss for 304 response")
				} else {
					body = cached
				}
			default:
				readErr = errors.New(resp.Status)
			}
			_ = resp.Body.Close()
			if readErr == nil {
				return body, nil
			}
			lastErr = readErr
		}
		if attempt+1 < attempts {
			sleep := baseDelay * time.Duration(1<<attempt)
			jitter := time.Duration(rand.Intn(150)) * time.Millisecond
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(sleep + jitter):
			}
		}
	}
	return nil, lastErr
}

// ============================================================================
// Vendor / Icon Canonical Mapping
// ============================================================================

type vendorCanonicalSpec struct {
	Name string
	Icon string
}

var canonicalProviderVendors = map[string]vendorCanonicalSpec{
	"openai":            {Name: "OpenAI", Icon: "OpenAI"},
	"anthropic":         {Name: "Anthropic", Icon: "Claude.Color"},
	"google":            {Name: "Google", Icon: "Gemini.Color"},
	"google-vertex":     {Name: "Google", Icon: "Gemini.Color"},
	"vertex_ai":         {Name: "Google", Icon: "Gemini.Color"},
	"vertex":            {Name: "Google", Icon: "Gemini.Color"},
	"deepseek":          {Name: "DeepSeek", Icon: "DeepSeek.Color"},
	"alibaba":           {Name: "Qwen", Icon: "Qwen.Color"},
	"alibaba-cn":        {Name: "Qwen", Icon: "Qwen.Color"},
	"qwen":              {Name: "Qwen", Icon: "Qwen.Color"},
	"dashscope":         {Name: "Qwen", Icon: "Qwen.Color"},
	"xai":               {Name: "xAI", Icon: "Grok"},
	"x-ai":              {Name: "xAI", Icon: "Grok"},
	"meta":              {Name: "Meta", Icon: "Meta.Color"},
	"meta-llama":        {Name: "Meta", Icon: "Meta.Color"},
	"mistral":           {Name: "Mistral", Icon: "Mistral.Color"},
	"mistralai":         {Name: "Mistral", Icon: "Mistral.Color"},
	"moonshotai":        {Name: "Moonshot", Icon: "Moonshot"},
	"moonshot":          {Name: "Moonshot", Icon: "Moonshot"},
	"zhipuai":           {Name: "Zhipu", Icon: "Zhipu.Color"},
	"zhipu":             {Name: "Zhipu", Icon: "Zhipu.Color"},
	"z-ai":              {Name: "Zhipu", Icon: "Zhipu.Color"},
	"minimax":           {Name: "MiniMax", Icon: "Minimax.Color"},
	"bytedance":         {Name: "Volcengine", Icon: "Doubao.Color"},
	"volcengine":        {Name: "Volcengine", Icon: "Doubao.Color"},
	"cohere":            {Name: "Cohere", Icon: "Cohere.Color"},
	"perplexity":        {Name: "Perplexity", Icon: "Perplexity.Color"},
	"jina":              {Name: "Jina", Icon: "Jina"},
	"baai":              {Name: "BAAI", Icon: "BAAI"},
	"01-ai":             {Name: "01.AI", Icon: "Yi.Color"},
	"stepfun":           {Name: "StepFun", Icon: "Stepfun.Color"},
	"baidu":             {Name: "Baidu", Icon: "Wenxin.Color"},
	"baidu-cloud":       {Name: "Baidu", Icon: "Wenxin.Color"},
	"tencent":           {Name: "Tencent", Icon: "Hunyuan.Color"},
	"black-forest-labs": {Name: "Black Forest Labs", Icon: "Flux"},
	"midjourney":        {Name: "Midjourney", Icon: "Midjourney"},
	"kling":             {Name: "Kling", Icon: "Kling.Color"},
	"suno":              {Name: "Suno", Icon: "Suno"},
	"amazon":            {Name: "Amazon", Icon: "Bedrock.Color"},
	"microsoft":         {Name: "Microsoft", Icon: "Azure.Color"},
	"nvidia":            {Name: "NVIDIA", Icon: "Nvidia.Color"},
	"ai21":              {Name: "AI21", Icon: "Ai21"},
	"stabilityai":       {Name: "Stability AI", Icon: "Stability.Color"},
	"nousresearch":      {Name: "NousResearch", Icon: "NousResearch"},
	"allenai":           {Name: "AllenAI", Icon: "OpenAI"},
	"liquid":            {Name: "Liquid", Icon: "Liquid"},
	"inflection":        {Name: "Inflection", Icon: "Inflection"},
	"reka":              {Name: "Reka", Icon: "Reka"},
	"xiaomi":            {Name: "Xiaomi", Icon: "Xiaomi"},
	"meituan":           {Name: "Meituan", Icon: "LongCat.Color"},
}

var firstPartyModelsDevProviders = map[string]bool{
	"openai":     true,
	"anthropic":  true,
	"google":     true,
	"deepseek":   true,
	"xai":        true,
	"mistral":    true,
	"cohere":     true,
	"alibaba":    true,
	"alibaba-cn": true,
	"zhipuai":    true,
	"moonshotai": true,
	"minimax":    true,
	"perplexity": true,
	"meta":       true,
	"bytedance":  true,
	"nvidia":     true,
	"amazon":     true,
}

func resolveProviderVendor(providerID, providerName, modelName string) vendorCanonicalSpec {
	pid := strings.ToLower(strings.TrimSpace(providerID))
	if spec, ok := canonicalProviderVendors[pid]; ok {
		return spec
	}
	if inferred := inferVendorFromModelName(modelName); inferred.Name != "" {
		return inferred
	}
	cleanName := strings.TrimSpace(providerName)
	if cleanName != "" {
		if spec, ok := canonicalProviderVendors[strings.ToLower(cleanName)]; ok {
			return spec
		}
		return vendorCanonicalSpec{Name: cleanName}
	}
	return vendorCanonicalSpec{}
}

func ensureVendorEntry(vendors map[string]model.Vendor, spec vendorCanonicalSpec) {
	name := strings.TrimSpace(spec.Name)
	if name == "" {
		return
	}
	existing, ok := vendors[name]
	if !ok {
		vendors[name] = model.Vendor{
			Name:   name,
			Icon:   spec.Icon,
			Status: 1,
		}
		return
	}
	if existing.Icon == "" && spec.Icon != "" {
		existing.Icon = spec.Icon
		vendors[name] = existing
	}
}

// ============================================================================
// Source Fetchers: models.dev, OpenRouter, LiteLLM
// ============================================================================

type modelsDevMetaProvider struct {
	ID     string                       `json:"id"`
	Name   string                       `json:"name"`
	Models map[string]modelsDevMetaItem `json:"models"`
}

type modelsDevMetaItem struct {
	ID               string `json:"id"`
	Name             string `json:"name"`
	Family           string `json:"family"`
	Attachment       bool   `json:"attachment"`
	Reasoning        bool   `json:"reasoning"`
	ToolCall         bool   `json:"tool_call"`
	StructuredOutput bool   `json:"structured_output"`
	Knowledge        string `json:"knowledge"`
	ReleaseDate      string `json:"release_date"`
	Modalities       struct {
		Input  []string `json:"input"`
		Output []string `json:"output"`
	} `json:"modalities"`
	Limit struct {
		Context flexibleInt `json:"context"`
		Output  flexibleInt `json:"output"`
	} `json:"limit"`
	Cost struct {
		CacheRead *float64 `json:"cache_read"`
	} `json:"cost"`
}

func normalizeUpstreamModality(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "text":
		return "text"
	case "image", "vision":
		return "image"
	case "audio", "speech":
		return "audio"
	case "video":
		return "video"
	case "pdf", "file", "document":
		return "file"
	default:
		return ""
	}
}

func normalizeUpstreamModalities(items []string) []string {
	out := make([]string, 0, len(items))
	for _, raw := range items {
		if m := normalizeUpstreamModality(raw); m != "" {
			out = append(out, m)
		}
	}
	return out
}

func specsRichnessScore(s model.ModelSpecs) int {
	score := 0
	if s.ContextLength > 0 {
		score += 2
	}
	if s.MaxOutputTokens > 0 {
		score += 2
	}
	if s.KnowledgeCutoff != "" {
		score++
	}
	if s.ReleaseDate != "" {
		score++
	}
	if s.ParameterCount != "" {
		score++
	}
	score += len(s.InputModalities)
	score += len(s.OutputModalities)
	score += len(s.Capabilities)
	return score
}

func fetchModelsDevCatalog(ctx context.Context) (map[string]model.MetadataValues, map[string]model.Vendor, error) {
	raw, err := fetchRawBytes(ctx, getModelsDevURL(), 25)
	if err != nil {
		return nil, nil, err
	}
	var payload map[string]modelsDevMetaProvider
	if err := common.Unmarshal(raw, &payload); err != nil {
		return nil, nil, fmt.Errorf("decode models.dev: %w", err)
	}
	if len(payload) == 0 {
		return nil, nil, errors.New("empty models.dev catalog")
	}

	providerIDs := make([]string, 0, len(payload))
	for pid := range payload {
		providerIDs = append(providerIDs, pid)
	}
	sort.Strings(providerIDs)

	type scoredValue struct {
		values     model.MetadataValues
		firstParty bool
		richness   int
		providerID string
	}
	best := make(map[string]scoredValue)
	vendors := make(map[string]model.Vendor)

	for _, pid := range providerIDs {
		prov := payload[pid]
		if len(prov.Models) == 0 {
			continue
		}
		isFirstParty := firstPartyModelsDevProviders[strings.ToLower(pid)]

		modelKeys := make([]string, 0, len(prov.Models))
		for k := range prov.Models {
			modelKeys = append(modelKeys, k)
		}
		sort.Strings(modelKeys)

		for _, key := range modelKeys {
			item := prov.Models[key]
			modelID := strings.TrimSpace(item.ID)
			if modelID == "" {
				modelID = strings.TrimSpace(key)
			}
			if modelID == "" {
				continue
			}

			inputMods := normalizeUpstreamModalities(item.Modalities.Input)
			outputMods := normalizeUpstreamModalities(item.Modalities.Output)
			if item.Attachment && !slices.Contains(inputMods, "file") {
				inputMods = append(inputMods, "file")
			}

			caps := make([]string, 0, 8)
			if item.ToolCall {
				caps = append(caps, "function_calling", "tools")
			}
			if item.Reasoning {
				caps = append(caps, "reasoning")
			}
			if item.StructuredOutput {
				caps = append(caps, "structured_output", "json_mode")
			}
			if item.Cost.CacheRead != nil {
				caps = append(caps, "caching")
			}
			if slices.Contains(inputMods, "image") {
				caps = append(caps, "vision")
			}
			lowerID := strings.ToLower(modelID)
			if strings.Contains(lowerID, "embedding") || strings.Contains(lowerID, "embed-") {
				caps = append(caps, "embeddings")
			} else if len(outputMods) == 0 || slices.Contains(outputMods, "text") {
				caps = append(caps, "streaming")
			}

			specs := model.NormalizeModelSpecs(model.ModelSpecs{
				ContextLength:    int(item.Limit.Context),
				MaxOutputTokens:  int(item.Limit.Output),
				KnowledgeCutoff:  strings.TrimSpace(item.Knowledge),
				ReleaseDate:      strings.TrimSpace(item.ReleaseDate),
				ParameterCount:   extractParameterCount(modelID),
				InputModalities:  inputMods,
				OutputModalities: outputMods,
				Capabilities:     caps,
			})

			vendorSpec := resolveProviderVendor(pid, prov.Name, modelID)
			if !isFirstParty {
				if inferred := inferVendorFromModelName(modelID); inferred.Name != "" {
					vendorSpec = inferred
				}
			}
			ensureVendorEntry(vendors, vendorSpec)

			vals := model.MetadataValues{
				Icon:     vendorSpec.Icon,
				Vendor:   vendorSpec.Name,
				NameRule: model.NameRuleExact,
				Status:   1,
			}
			if !specs.IsEmpty() {
				s := specs
				vals.Specs = &s
			}

			candidate := scoredValue{
				values:     vals,
				firstParty: isFirstParty,
				richness:   specsRichnessScore(specs),
				providerID: pid,
			}

			register := func(regKey string) {
				if regKey == "" {
					return
				}
				prev, exists := best[regKey]
				if !exists {
					best[regKey] = candidate
					return
				}
				if candidate.firstParty != prev.firstParty {
					if candidate.firstParty {
						best[regKey] = candidate
					}
					return
				}
				if candidate.richness > prev.richness {
					best[regKey] = candidate
				}
			}

			register(modelID)
			if _, bare, hasSlash := strings.Cut(modelID, "/"); hasSlash && strings.TrimSpace(bare) != "" && !strings.Contains(bare, ":") {
				register(strings.TrimSpace(bare))
			}
		}
	}

	result := make(map[string]model.MetadataValues, len(best))
	for k, v := range best {
		result[k] = v.values
	}
	return result, vendors, nil
}

type openRouterMetaResponse struct {
	Data []openRouterMetaItem `json:"data"`
}

type openRouterMetaItem struct {
	ID            string      `json:"id"`
	Name          string      `json:"name"`
	Description   string      `json:"description"`
	Created       int64       `json:"created"`
	ContextLength flexibleInt `json:"context_length"`
	Architecture  struct {
		Modality         string   `json:"modality"`
		InputModalities  []string `json:"input_modalities"`
		OutputModalities []string `json:"output_modalities"`
	} `json:"architecture"`
	TopProvider struct {
		ContextLength       flexibleInt `json:"context_length"`
		MaxCompletionTokens flexibleInt `json:"max_completion_tokens"`
	} `json:"top_provider"`
	SupportedParameters []string `json:"supported_parameters"`
}

var reMarkdownLink = regexp.MustCompile(`\[([^\]]+)\]\([^)]+\)`)

func trimDescriptionSummary(raw string, maxRunes int) string {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return ""
	}
	cleaned = reMarkdownLink.ReplaceAllString(cleaned, "$1")
	cleaned = strings.ReplaceAll(cleaned, "**", "")
	cleaned = strings.ReplaceAll(cleaned, "__", "")
	if firstPara, _, found := strings.Cut(cleaned, "\n\n"); found && strings.TrimSpace(firstPara) != "" {
		cleaned = strings.TrimSpace(firstPara)
	}
	cleaned = strings.Join(strings.Fields(cleaned), " ")
	runes := []rune(cleaned)
	if len(runes) <= maxRunes {
		return cleaned
	}
	return strings.TrimSpace(string(runes[:maxRunes-1])) + "…"
}

func parseOpenRouterModalityString(modality string) ([]string, []string) {
	left, right, ok := strings.Cut(strings.ToLower(strings.TrimSpace(modality)), "->")
	if !ok {
		return nil, nil
	}
	parseSide := func(side string) []string {
		var out []string
		for part := range strings.SplitSeq(side, "+") {
			if m := normalizeUpstreamModality(part); m != "" {
				out = append(out, m)
			}
		}
		return out
	}
	return parseSide(left), parseSide(right)
}

func fetchOpenRouterCatalog(ctx context.Context) (map[string]model.MetadataValues, map[string]model.Vendor, error) {
	raw, err := fetchRawBytes(ctx, getOpenRouterURL(), 25)
	if err != nil {
		return nil, nil, err
	}
	var payload openRouterMetaResponse
	if err := common.Unmarshal(raw, &payload); err != nil {
		return nil, nil, fmt.Errorf("decode OpenRouter models: %w", err)
	}
	if len(payload.Data) == 0 {
		return nil, nil, errors.New("empty OpenRouter catalog")
	}

	models := make(map[string]model.MetadataValues, len(payload.Data)*2)
	vendors := make(map[string]model.Vendor)

	for _, item := range payload.Data {
		id := strings.TrimSpace(item.ID)
		if id == "" {
			continue
		}
		ctxLen := max(int(item.ContextLength), int(item.TopProvider.ContextLength))
		maxOut := int(item.TopProvider.MaxCompletionTokens)

		inputMods := normalizeUpstreamModalities(item.Architecture.InputModalities)
		outputMods := normalizeUpstreamModalities(item.Architecture.OutputModalities)
		if len(inputMods) == 0 && len(outputMods) == 0 && item.Architecture.Modality != "" {
			inputMods, outputMods = parseOpenRouterModalityString(item.Architecture.Modality)
		}

		caps := make([]string, 0, 8)
		paramSet := make(map[string]bool, len(item.SupportedParameters))
		for _, p := range item.SupportedParameters {
			paramSet[strings.ToLower(strings.TrimSpace(p))] = true
		}
		if paramSet["tools"] || paramSet["tool_choice"] {
			caps = append(caps, "function_calling", "tools")
		}
		if paramSet["structured_outputs"] {
			caps = append(caps, "structured_output")
		}
		if paramSet["response_format"] {
			caps = append(caps, "json_mode")
		}
		if paramSet["reasoning"] || paramSet["include_reasoning"] {
			caps = append(caps, "reasoning")
		}
		if paramSet["web_search_options"] {
			caps = append(caps, "web_search")
		}
		if slices.Contains(inputMods, "image") {
			caps = append(caps, "vision")
		}
		lowerID := strings.ToLower(id)
		if strings.Contains(lowerID, "embedding") {
			caps = append(caps, "embeddings")
		} else if len(outputMods) == 0 || slices.Contains(outputMods, "text") {
			caps = append(caps, "streaming")
		}

		releaseDate := ""
		if item.Created > 946684800 {
			releaseDate = time.Unix(item.Created, 0).UTC().Format("2006-01-02")
		}

		specs := model.NormalizeModelSpecs(model.ModelSpecs{
			ContextLength:    ctxLen,
			MaxOutputTokens:  maxOut,
			ReleaseDate:      releaseDate,
			ParameterCount:   extractParameterCount(id),
			InputModalities:  inputMods,
			OutputModalities: outputMods,
			Capabilities:     caps,
		})

		providerPrefix, bareName, hasSlash := strings.Cut(id, "/")
		vendorSpec := resolveProviderVendor(providerPrefix, "", id)
		ensureVendorEntry(vendors, vendorSpec)

		vals := model.MetadataValues{
			Description: trimDescriptionSummary(item.Description, 240),
			Icon:        vendorSpec.Icon,
			Vendor:      vendorSpec.Name,
			NameRule:    model.NameRuleExact,
			Status:      1,
		}
		if !specs.IsEmpty() {
			s := specs
			vals.Specs = &s
		}

		models[id] = vals
		if hasSlash && bareName != "" && !strings.Contains(bareName, ":") {
			if prev, exists := models[bareName]; !exists || specsRichnessScore(derefSpecs(vals.Specs)) > specsRichnessScore(derefSpecs(prev.Specs)) {
				models[bareName] = vals
			}
		}
	}

	return models, vendors, nil
}

type liteLLMMetaEntry struct {
	LiteLLMProvider         string      `json:"litellm_provider"`
	Mode                    string      `json:"mode"`
	MaxInputTokens          flexibleInt `json:"max_input_tokens"`
	MaxOutputTokens         flexibleInt `json:"max_output_tokens"`
	MaxTokens               flexibleInt `json:"max_tokens"`
	SupportsVision          bool        `json:"supports_vision"`
	SupportsFunctionCalling bool        `json:"supports_function_calling"`
	SupportsParallelFunc    bool        `json:"supports_parallel_function_calling"`
	SupportsResponseSchema  bool        `json:"supports_response_schema"`
	SupportsReasoning       bool        `json:"supports_reasoning"`
	SupportsPromptCaching   bool        `json:"supports_prompt_caching"`
	SupportsWebSearch       bool        `json:"supports_web_search"`
	SupportsSystemMessages  *bool       `json:"supports_system_messages"`
	SupportsAudioInput      bool        `json:"supports_audio_input"`
	SupportsAudioOutput     bool        `json:"supports_audio_output"`
	SupportsPDFInput        bool        `json:"supports_pdf_input"`
}

func fetchLiteLLMCatalog(ctx context.Context) (map[string]model.MetadataValues, map[string]model.Vendor, error) {
	raw, err := fetchRawBytes(ctx, getLiteLLMURL(), 30)
	if err != nil {
		return nil, nil, err
	}
	var rawMap map[string]json.RawMessage
	if err := common.Unmarshal(raw, &rawMap); err != nil {
		return nil, nil, fmt.Errorf("decode LiteLLM catalog: %w", err)
	}
	if len(rawMap) == 0 {
		return nil, nil, errors.New("empty LiteLLM catalog")
	}

	keys := make([]string, 0, len(rawMap))
	for k := range rawMap {
		if k == "sample_spec" || strings.TrimSpace(k) == "" {
			continue
		}
		keys = append(keys, k)
	}
	sort.Strings(keys)

	models := make(map[string]model.MetadataValues, len(keys))
	vendors := make(map[string]model.Vendor)

	for _, key := range keys {
		var entry liteLLMMetaEntry
		if err := common.Unmarshal(rawMap[key], &entry); err != nil {
			continue
		}
		ctxLen := int(entry.MaxInputTokens)
		if ctxLen <= 0 {
			ctxLen = int(entry.MaxTokens)
		}
		maxOut := int(entry.MaxOutputTokens)
		if maxOut <= 0 && int(entry.MaxInputTokens) > 0 && int(entry.MaxTokens) > 0 {
			maxOut = int(entry.MaxTokens)
		}

		mode := strings.ToLower(strings.TrimSpace(entry.Mode))
		inputMods := make([]string, 0, 4)
		outputMods := make([]string, 0, 3)
		caps := make([]string, 0, 10)
		endpoints := ""

		switch mode {
		case "embedding":
			inputMods = append(inputMods, "text")
			caps = append(caps, "embeddings")
			endpoints = `["embeddings"]`
		case "image_generation":
			inputMods = append(inputMods, "text")
			outputMods = append(outputMods, "image")
			endpoints = `["image-generation"]`
		case "audio_transcription":
			inputMods = append(inputMods, "audio")
			outputMods = append(outputMods, "text")
			endpoints = `["openai"]`
		case "audio_speech":
			inputMods = append(inputMods, "text")
			outputMods = append(outputMods, "audio")
			endpoints = `["openai"]`
		case "rerank":
			inputMods = append(inputMods, "text")
			endpoints = `["jina-rerank"]`
		default:
			if mode == "" || mode == "chat" || mode == "completion" || mode == "responses" {
				inputMods = append(inputMods, "text")
				outputMods = append(outputMods, "text")
				caps = append(caps, "streaming")
			}
		}

		if entry.SupportsVision {
			inputMods = append(inputMods, "image")
			caps = append(caps, "vision")
		}
		if entry.SupportsAudioInput {
			inputMods = append(inputMods, "audio")
		}
		if entry.SupportsAudioOutput {
			outputMods = append(outputMods, "audio")
		}
		if entry.SupportsPDFInput {
			inputMods = append(inputMods, "file")
		}
		if entry.SupportsFunctionCalling || entry.SupportsParallelFunc {
			caps = append(caps, "function_calling", "tools")
		}
		if entry.SupportsResponseSchema {
			caps = append(caps, "structured_output", "json_mode")
		}
		if entry.SupportsReasoning {
			caps = append(caps, "reasoning")
		}
		if entry.SupportsPromptCaching {
			caps = append(caps, "caching")
		}
		if entry.SupportsWebSearch {
			caps = append(caps, "web_search")
		}
		if entry.SupportsSystemMessages != nil && *entry.SupportsSystemMessages {
			caps = append(caps, "system_prompt")
		}

		specs := model.NormalizeModelSpecs(model.ModelSpecs{
			ContextLength:    ctxLen,
			MaxOutputTokens:  maxOut,
			ParameterCount:   extractParameterCount(key),
			InputModalities:  inputMods,
			OutputModalities: outputMods,
			Capabilities:     caps,
		})
		if specs.IsEmpty() && endpoints == "" {
			continue
		}

		vendorSpec := inferVendorFromModelName(key)
		if vendorSpec.Name == "" {
			vendorSpec = resolveProviderVendor(entry.LiteLLMProvider, "", key)
		}
		ensureVendorEntry(vendors, vendorSpec)

		if endpoints == "" {
			endpoints = inferDefaultEndpoints(key, vendorSpec.Name)
		}

		vals := model.MetadataValues{
			Icon:      vendorSpec.Icon,
			Vendor:    vendorSpec.Name,
			Endpoints: endpoints,
			NameRule:  model.NameRuleExact,
			Status:    1,
		}
		if !specs.IsEmpty() {
			s := specs
			vals.Specs = &s
		}
		models[key] = vals
	}

	return models, vendors, nil
}

// ============================================================================
// Fuzzy Model Name Canonicalizer
// ============================================================================

var (
	reTrailingDateISO     = regexp.MustCompile(`(?i)[-_@](?:20\d{2}[-_]?\d{2}[-_]?\d{2}|20\d{2}[-_]?\d{2}|\d{4})$`)
	reTrailingMMDD        = regexp.MustCompile(`(?i)[-_](?:0[1-9]|1[0-2])[-_](?:0[1-9]|[12]\d|3[01])$`)
	reTrailingReleaseTags = regexp.MustCompile(`(?i)[-_](?:latest|preview|exp|experimental|beta|alpha|rc\d*|v\d+(?:\.\d+)?)$`)
	reDigitDotDigit       = regexp.MustCompile(`(\d)\.(\d)`)
	reParamCount          = regexp.MustCompile(`(?i)(?:^|[-_/])(\d+(?:\.\d+)?[bm](?:-a\d+(?:\.\d+)?[bm])?)(?:$|[-_/])`)
)

var knownProviderPrefixes = []string{
	"openai/", "anthropic/", "google/", "deepseek/", "x-ai/", "xai/",
	"meta-llama/", "meta/", "mistralai/", "mistral/", "qwen/", "alibaba/",
	"z-ai/", "zhipu/", "zhipuai/", "moonshotai/", "moonshot/", "minimax/",
	"cohere/", "perplexity/", "bytedance/", "volcengine/", "bytedance-seed/",
	"azure/", "azure_ai/", "bedrock/", "vertex_ai/", "vertex/", "openrouter/",
	"together_ai/", "together/", "fireworks_ai/", "fireworks/", "groq/",
	"nvidia/", "amazon/", "microsoft/", "01-ai/", "stepfun/", "baai/", "jina/",
	"anthropic.", "meta.", "mistral.", "cohere.", "amazon.", "deepseek.",
}

func extractParameterCount(modelName string) string {
	m := reParamCount.FindStringSubmatch(modelName)
	if len(m) < 2 {
		return ""
	}
	return strings.ToUpper(m[1])
}

func stripModelProviderPrefix(name string) string {
	lower := strings.ToLower(strings.TrimSpace(name))
	for _, prefix := range knownProviderPrefixes {
		if strings.HasPrefix(lower, prefix) {
			return strings.TrimSpace(name[len(prefix):])
		}
	}
	return strings.TrimSpace(name)
}

func stripModelVariantTag(name string) string {
	s := strings.TrimSpace(name)
	if base, _, found := strings.Cut(s, ":"); found && strings.TrimSpace(base) != "" {
		s = strings.TrimSpace(base)
	}
	if base, _, found := strings.Cut(s, "@"); found && strings.TrimSpace(base) != "" {
		s = strings.TrimSpace(base)
	}
	return s
}

func canonicalizeModelKey(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	s = stripModelVariantTag(s)
	for range 2 {
		stripped := stripModelProviderPrefix(s)
		if stripped == s {
			break
		}
		s = stripped
	}
	for range 4 {
		next := reTrailingDateISO.ReplaceAllString(s, "")
		next = reTrailingMMDD.ReplaceAllString(next, "")
		next = reTrailingReleaseTags.ReplaceAllString(next, "")
		if next == s || next == "" {
			break
		}
		s = next
	}
	s = reDigitDotDigit.ReplaceAllString(s, "$1-$2")
	s = strings.ReplaceAll(s, "_", "-")
	return strings.Trim(s, "-/ ")
}

// ============================================================================
// Offline Local Smart Inference
// ============================================================================

type vendorPatternRule struct {
	Spec     vendorCanonicalSpec
	Patterns []string
}

var localVendorRules = []vendorPatternRule{
	{Spec: vendorCanonicalSpec{Name: "OpenAI", Icon: "OpenAI"}, Patterns: []string{"gpt", "chatgpt", "o1", "o3", "o4", "dall-e", "dalle", "whisper", "tts-", "sora", "text-embedding", "codex", "davinci", "babbage", "openai"}},
	{Spec: vendorCanonicalSpec{Name: "Anthropic", Icon: "Claude.Color"}, Patterns: []string{"claude", "anthropic"}},
	{Spec: vendorCanonicalSpec{Name: "Google", Icon: "Gemini.Color"}, Patterns: []string{"gemini", "gemma", "imagen", "veo", "palm", "vertex", "google"}},
	{Spec: vendorCanonicalSpec{Name: "DeepSeek", Icon: "DeepSeek.Color"}, Patterns: []string{"deepseek"}},
	{Spec: vendorCanonicalSpec{Name: "Qwen", Icon: "Qwen.Color"}, Patterns: []string{"qwen", "qwq", "qvq", "wanx", "tongyi", "bailian", "alibaba"}},
	{Spec: vendorCanonicalSpec{Name: "xAI", Icon: "Grok"}, Patterns: []string{"grok", "xai", "x-ai"}},
	{Spec: vendorCanonicalSpec{Name: "Meta", Icon: "Meta.Color"}, Patterns: []string{"llama", "meta"}},
	{Spec: vendorCanonicalSpec{Name: "Mistral", Icon: "Mistral.Color"}, Patterns: []string{"mistral", "mixtral", "codestral", "pixtral", "ministral", "devstral", "magistral"}},
	{Spec: vendorCanonicalSpec{Name: "Moonshot", Icon: "Moonshot"}, Patterns: []string{"kimi", "moonshot"}},
	{Spec: vendorCanonicalSpec{Name: "Zhipu", Icon: "Zhipu.Color"}, Patterns: []string{"glm", "chatglm", "cogview", "cogvideo", "zhipu", "z-ai"}},
	{Spec: vendorCanonicalSpec{Name: "MiniMax", Icon: "Minimax.Color"}, Patterns: []string{"minimax", "abab"}},
	{Spec: vendorCanonicalSpec{Name: "Volcengine", Icon: "Doubao.Color"}, Patterns: []string{"doubao", "seedream", "seedance", "volc", "bytedance"}},
	{Spec: vendorCanonicalSpec{Name: "Cohere", Icon: "Cohere.Color"}, Patterns: []string{"cohere", "command-r", "command-a", "rerank-english", "rerank-multilingual", "rerank-v"}},
	{Spec: vendorCanonicalSpec{Name: "Perplexity", Icon: "Perplexity.Color"}, Patterns: []string{"sonar", "perplexity"}},
	{Spec: vendorCanonicalSpec{Name: "Jina", Icon: "Jina"}, Patterns: []string{"jina"}},
	{Spec: vendorCanonicalSpec{Name: "BAAI", Icon: "BAAI"}, Patterns: []string{"bge-", "baai"}},
	{Spec: vendorCanonicalSpec{Name: "Black Forest Labs", Icon: "Flux"}, Patterns: []string{"flux"}},
	{Spec: vendorCanonicalSpec{Name: "Midjourney", Icon: "Midjourney"}, Patterns: []string{"midjourney", "mj_"}},
	{Spec: vendorCanonicalSpec{Name: "Kling", Icon: "Kling.Color"}, Patterns: []string{"kling"}},
	{Spec: vendorCanonicalSpec{Name: "Suno", Icon: "Suno"}, Patterns: []string{"suno"}},
	{Spec: vendorCanonicalSpec{Name: "01.AI", Icon: "Yi.Color"}, Patterns: []string{"yi-", "01-ai"}},
	{Spec: vendorCanonicalSpec{Name: "StepFun", Icon: "Stepfun.Color"}, Patterns: []string{"step-"}},
	{Spec: vendorCanonicalSpec{Name: "Baidu", Icon: "Wenxin.Color"}, Patterns: []string{"ernie", "qianfan"}},
	{Spec: vendorCanonicalSpec{Name: "Tencent", Icon: "Hunyuan.Color"}, Patterns: []string{"hunyuan"}},
	{Spec: vendorCanonicalSpec{Name: "iFlytek", Icon: "Spark.Color"}, Patterns: []string{"spark"}},
}

func matchesTokenPrefix(lower string, token string) bool {
	if token == "o1" || token == "o3" || token == "o4" {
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
	return strings.Contains(lower, token)
}

func inferVendorFromModelName(modelName string) vendorCanonicalSpec {
	lower := strings.ToLower(strings.TrimSpace(modelName))
	if lower == "" {
		return vendorCanonicalSpec{}
	}
	for _, rule := range localVendorRules {
		for _, pat := range rule.Patterns {
			if matchesTokenPrefix(lower, pat) {
				return rule.Spec
			}
		}
	}
	return vendorCanonicalSpec{}
}

func inferDefaultEndpoints(modelName string, vendorName string) string {
	lower := strings.ToLower(strings.TrimSpace(modelName))
	switch {
	case strings.Contains(lower, "embedding") || strings.Contains(lower, "embed-") || strings.HasPrefix(lower, "bge-") || strings.Contains(lower, "/bge-"):
		return `["embeddings"]`
	case strings.Contains(lower, "rerank"):
		return `["jina-rerank"]`
	case strings.Contains(lower, "dall-e") || strings.Contains(lower, "gpt-image") || strings.Contains(lower, "imagen") || strings.Contains(lower, "flux") || strings.Contains(lower, "seedream") || strings.Contains(lower, "cogview") || strings.Contains(lower, "wanx") || strings.Contains(lower, "midjourney") || strings.HasPrefix(lower, "mj_"):
		return `["image-generation"]`
	case strings.EqualFold(vendorName, "Anthropic") || strings.Contains(lower, "claude"):
		return `["anthropic","openai"]`
	case strings.EqualFold(vendorName, "Google") || strings.Contains(lower, "gemini"):
		return `["gemini","openai"]`
	case strings.EqualFold(vendorName, "OpenAI") && (strings.Contains(lower, "gpt-5") || strings.Contains(lower, "gpt-4.1") || strings.Contains(lower, "gpt-4o") || matchesTokenPrefix(lower, "o1") || matchesTokenPrefix(lower, "o3") || matchesTokenPrefix(lower, "o4")):
		return `["openai","openai-response"]`
	default:
		return `["openai"]`
	}
}

func synthesizeTagsFromSpecs(specs model.ModelSpecs, modelName string, locale string) string {
	lower := strings.ToLower(modelName)
	var keys []string
	addKey := func(k string) {
		if !slices.Contains(keys, k) {
			keys = append(keys, k)
		}
	}

	if slices.Contains(specs.Capabilities, "embeddings") || strings.Contains(lower, "embedding") {
		addKey("embedding")
	} else if strings.Contains(lower, "rerank") {
		addKey("rerank")
	} else if slices.Contains(specs.OutputModalities, "image") && !slices.Contains(specs.OutputModalities, "text") {
		addKey("image_gen")
	} else if slices.Contains(specs.OutputModalities, "video") {
		addKey("video_gen")
	} else if slices.Contains(specs.OutputModalities, "audio") && !slices.Contains(specs.OutputModalities, "text") {
		addKey("audio")
	} else {
		if slices.Contains(specs.Capabilities, "reasoning") {
			addKey("reasoning")
		}
		if slices.Contains(specs.Capabilities, "vision") || slices.Contains(specs.InputModalities, "image") {
			addKey("vision")
		}
		if slices.Contains(specs.Capabilities, "tools") || slices.Contains(specs.Capabilities, "function_calling") {
			addKey("tools")
		}
		if strings.Contains(lower, "coder") || strings.Contains(lower, "codex") || strings.Contains(lower, "codestral") || strings.Contains(lower, "devstral") {
			addKey("code")
		}
		if slices.Contains(specs.Capabilities, "web_search") || strings.Contains(lower, "sonar") {
			addKey("search")
		}
		if len(keys) == 0 {
			addKey("chat")
		}
	}
	if len(keys) > 4 {
		keys = keys[:4]
	}

	labelMap := map[string]map[string]string{
		"zh": {
			"reasoning": "推理",
			"vision":    "视觉",
			"tools":     "工具调用",
			"code":      "代码",
			"search":    "联网搜索",
			"chat":      "对话",
			"embedding": "向量嵌入",
			"rerank":    "重排序",
			"image_gen": "图像生成",
			"video_gen": "视频生成",
			"audio":     "语音",
		},
		"ja": {
			"reasoning": "推論",
			"vision":    "ビジョン",
			"tools":     "ツール呼出",
			"code":      "コード",
			"search":    "検索",
			"chat":      "チャット",
			"embedding": "埋め込み",
			"rerank":    "リランク",
			"image_gen": "画像生成",
			"video_gen": "動画生成",
			"audio":     "音声",
		},
		"en": {
			"reasoning": "Reasoning",
			"vision":    "Vision",
			"tools":     "Tools",
			"code":      "Code",
			"search":    "Web Search",
			"chat":      "Chat",
			"embedding": "Embedding",
			"rerank":    "Rerank",
			"image_gen": "Image Gen",
			"video_gen": "Video Gen",
			"audio":     "Audio",
		},
	}
	labels := labelMap[locale]
	if labels == nil {
		labels = labelMap["en"]
	}
	out := make([]string, 0, len(keys))
	for _, k := range keys {
		if label := labels[k]; label != "" {
			out = append(out, label)
		}
	}
	return strings.Join(out, ",")
}

func formatContextShort(tokens int) string {
	if tokens >= 1_000_000 {
		m := float64(tokens) / 1_000_000.0
		if tokens%1_000_000 == 0 {
			return fmt.Sprintf("%dM", tokens/1_000_000)
		}
		return fmt.Sprintf("%.1fM", m)
	}
	if tokens >= 1_000 {
		return fmt.Sprintf("%dK", tokens/1_000)
	}
	return fmt.Sprintf("%d", tokens)
}

func synthesizeDescription(modelName, vendorName string, specs model.ModelSpecs, locale string) string {
	lower := strings.ToLower(modelName)
	prefix := vendorName
	if prefix == "" {
		prefix = modelName
	}

	kind := "chat"
	switch {
	case slices.Contains(specs.Capabilities, "embeddings") || strings.Contains(lower, "embedding"):
		kind = "embedding"
	case strings.Contains(lower, "rerank"):
		kind = "rerank"
	case slices.Contains(specs.OutputModalities, "image") && !slices.Contains(specs.OutputModalities, "text"):
		kind = "image"
	case slices.Contains(specs.OutputModalities, "video"):
		kind = "video"
	case slices.Contains(specs.OutputModalities, "audio") && !slices.Contains(specs.OutputModalities, "text"):
		kind = "audio"
	case slices.Contains(specs.InputModalities, "audio") && !slices.Contains(specs.InputModalities, "text"):
		kind = "stt"
	case slices.Contains(specs.Capabilities, "reasoning") && slices.Contains(specs.Capabilities, "vision"):
		kind = "reasoning_vision"
	case slices.Contains(specs.Capabilities, "reasoning"):
		kind = "reasoning"
	case slices.Contains(specs.Capabilities, "vision"):
		kind = "vision"
	}

	ctxPart := ""
	if specs.ContextLength > 0 {
		ctxPart = formatContextShort(specs.ContextLength)
	}

	switch locale {
	case "zh":
		base := map[string]string{
			"embedding":        fmt.Sprintf("%s 文本向量嵌入模型", prefix),
			"rerank":           fmt.Sprintf("%s 检索重排序模型", prefix),
			"image":            fmt.Sprintf("%s 图像生成模型", prefix),
			"video":            fmt.Sprintf("%s 视频生成模型", prefix),
			"audio":            fmt.Sprintf("%s 语音合成模型", prefix),
			"stt":              fmt.Sprintf("%s 语音识别转录模型", prefix),
			"reasoning_vision": fmt.Sprintf("%s 多模态深度推理模型", prefix),
			"reasoning":        fmt.Sprintf("%s 深度推理对话模型", prefix),
			"vision":           fmt.Sprintf("%s 多模态视觉对话模型", prefix),
			"chat":             fmt.Sprintf("%s 通用对话大语言模型", prefix),
		}[kind]
		if ctxPart != "" && kind != "image" && kind != "video" && kind != "audio" && kind != "stt" {
			return fmt.Sprintf("%s，支持 %s 上下文窗口", base, ctxPart)
		}
		return base
	case "ja":
		base := map[string]string{
			"embedding":        fmt.Sprintf("%s テキスト埋め込みモデル", prefix),
			"rerank":           fmt.Sprintf("%s 検索リランキングモデル", prefix),
			"image":            fmt.Sprintf("%s 画像生成モデル", prefix),
			"video":            fmt.Sprintf("%s 動画生成モデル", prefix),
			"audio":            fmt.Sprintf("%s 音声合成モデル", prefix),
			"stt":              fmt.Sprintf("%s 音声認識モデル", prefix),
			"reasoning_vision": fmt.Sprintf("%s マルチモーダル推論モデル", prefix),
			"reasoning":        fmt.Sprintf("%s 推論特化チャットモデル", prefix),
			"vision":           fmt.Sprintf("%s マルチモーダル対話モデル", prefix),
			"chat":             fmt.Sprintf("%s 汎用対話モデル", prefix),
		}[kind]
		if ctxPart != "" && kind != "image" && kind != "video" && kind != "audio" && kind != "stt" {
			return fmt.Sprintf("%s（%s コンテキスト対応）", base, ctxPart)
		}
		return base
	default:
		base := map[string]string{
			"embedding":        fmt.Sprintf("%s text embedding model", prefix),
			"rerank":           fmt.Sprintf("%s retrieval reranking model", prefix),
			"image":            fmt.Sprintf("%s image generation model", prefix),
			"video":            fmt.Sprintf("%s video generation model", prefix),
			"audio":            fmt.Sprintf("%s text-to-speech audio model", prefix),
			"stt":              fmt.Sprintf("%s speech transcription model", prefix),
			"reasoning_vision": fmt.Sprintf("%s multimodal reasoning model", prefix),
			"reasoning":        fmt.Sprintf("%s reasoning language model", prefix),
			"vision":           fmt.Sprintf("%s multimodal vision chat model", prefix),
			"chat":             fmt.Sprintf("%s general-purpose chat model", prefix),
		}[kind]
		if ctxPart != "" && kind != "image" && kind != "video" && kind != "audio" && kind != "stt" {
			return fmt.Sprintf("%s with %s context window", base, ctxPart)
		}
		return base
	}
}

// inferLocalMetadata produces high-signal offline metadata from model naming
// conventions and known model family defaults.
func inferLocalMetadata(modelName string, locale string) (model.MetadataValues, model.Vendor, bool) {
	trimmed := strings.TrimSpace(modelName)
	if trimmed == "" {
		return model.MetadataValues{}, model.Vendor{}, false
	}
	lower := strings.ToLower(trimmed)
	vendorSpec := inferVendorFromModelName(trimmed)
	endpoints := inferDefaultEndpoints(trimmed, vendorSpec.Name)

	specs := model.ModelSpecs{
		ParameterCount: extractParameterCount(trimmed),
	}

	switch {
	case strings.Contains(lower, "embedding") || strings.Contains(lower, "embed-") || strings.HasPrefix(lower, "bge-") || strings.Contains(lower, "/bge-"):
		specs.InputModalities = []string{"text"}
		specs.Capabilities = []string{"embeddings"}
		if strings.Contains(lower, "text-embedding-3") || strings.Contains(lower, "text-embedding-ada") {
			specs.ContextLength = 8191
		}
	case strings.Contains(lower, "rerank"):
		specs.InputModalities = []string{"text"}
	case strings.Contains(lower, "dall-e") || strings.Contains(lower, "gpt-image") || strings.Contains(lower, "imagen") || strings.Contains(lower, "flux") || strings.Contains(lower, "seedream") || strings.Contains(lower, "cogview") || strings.Contains(lower, "wanx") || strings.Contains(lower, "midjourney") || strings.HasPrefix(lower, "mj_"):
		specs.InputModalities = []string{"text"}
		specs.OutputModalities = []string{"image"}
	case strings.Contains(lower, "whisper") || strings.Contains(lower, "transcribe"):
		specs.InputModalities = []string{"audio"}
		specs.OutputModalities = []string{"text"}
	case strings.Contains(lower, "tts-") || strings.Contains(lower, "cosyvoice"):
		specs.InputModalities = []string{"text"}
		specs.OutputModalities = []string{"audio"}
	case strings.Contains(lower, "sora") || strings.Contains(lower, "veo") || strings.Contains(lower, "kling") || strings.Contains(lower, "seedance") || strings.Contains(lower, "cogvideo"):
		specs.InputModalities = []string{"text", "image"}
		specs.OutputModalities = []string{"video"}
	default:
		specs.InputModalities = []string{"text"}
		specs.OutputModalities = []string{"text"}
		specs.Capabilities = []string{"streaming", "system_prompt"}

		switch {
		case strings.Contains(lower, "claude-opus-4") || strings.Contains(lower, "claude-sonnet-4") || strings.Contains(lower, "claude-4"):
			specs.ContextLength = 200000
			specs.MaxOutputTokens = 64000
			specs.InputModalities = []string{"text", "image", "file"}
			specs.Capabilities = append(specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "caching", "structured_output")
		case strings.Contains(lower, "claude-3-7") || strings.Contains(lower, "claude-3.7"):
			specs.ContextLength = 200000
			specs.MaxOutputTokens = 64000
			specs.InputModalities = []string{"text", "image", "file"}
			specs.Capabilities = append(specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "caching")
		case strings.Contains(lower, "claude-3-5") || strings.Contains(lower, "claude-3.5") || strings.Contains(lower, "claude-haiku-4"):
			specs.ContextLength = 200000
			specs.MaxOutputTokens = 8192
			specs.InputModalities = []string{"text", "image", "file"}
			specs.Capabilities = append(specs.Capabilities, "vision", "function_calling", "tools", "caching")
		case strings.Contains(lower, "claude"):
			specs.ContextLength = 200000
			specs.MaxOutputTokens = 4096
			specs.InputModalities = []string{"text", "image"}
			specs.Capabilities = append(specs.Capabilities, "vision", "function_calling", "tools")

		case strings.Contains(lower, "gpt-5"):
			specs.ContextLength = 400000
			specs.MaxOutputTokens = 128000
			specs.InputModalities = []string{"text", "image", "file"}
			specs.Capabilities = append(specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "structured_output", "json_mode", "caching")
		case strings.Contains(lower, "gpt-4.1") || strings.Contains(lower, "gpt-4-1"):
			specs.ContextLength = 1047576
			specs.MaxOutputTokens = 32768
			specs.InputModalities = []string{"text", "image"}
			specs.Capabilities = append(specs.Capabilities, "vision", "function_calling", "tools", "structured_output", "json_mode", "caching")
		case strings.Contains(lower, "gpt-4o"):
			specs.ContextLength = 128000
			specs.MaxOutputTokens = 16384
			specs.InputModalities = []string{"text", "image"}
			specs.Capabilities = append(specs.Capabilities, "vision", "function_calling", "tools", "structured_output", "json_mode", "caching")
		case matchesTokenPrefix(lower, "o3") || matchesTokenPrefix(lower, "o4") || matchesTokenPrefix(lower, "o1"):
			specs.ContextLength = 200000
			specs.MaxOutputTokens = 100000
			specs.InputModalities = []string{"text", "image"}
			specs.Capabilities = append(specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "structured_output", "json_mode")
		case strings.Contains(lower, "gpt-4"):
			specs.ContextLength = 128000
			specs.MaxOutputTokens = 4096
			specs.Capabilities = append(specs.Capabilities, "function_calling", "tools", "json_mode")

		case strings.Contains(lower, "gemini-2.5") || strings.Contains(lower, "gemini-2-5") || strings.Contains(lower, "gemini-3"):
			specs.ContextLength = 1048576
			specs.MaxOutputTokens = 65536
			specs.InputModalities = []string{"text", "image", "audio", "video", "file"}
			specs.Capabilities = append(specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "structured_output", "json_mode", "caching")
		case strings.Contains(lower, "gemini-2.0") || strings.Contains(lower, "gemini-2-0") || strings.Contains(lower, "gemini-1.5") || strings.Contains(lower, "gemini-1-5"):
			specs.ContextLength = 1048576
			specs.MaxOutputTokens = 8192
			specs.InputModalities = []string{"text", "image", "audio", "video", "file"}
			specs.Capabilities = append(specs.Capabilities, "vision", "function_calling", "tools", "structured_output", "json_mode", "caching")
		case strings.Contains(lower, "gemini"):
			specs.ContextLength = 128000
			specs.MaxOutputTokens = 8192
			specs.InputModalities = []string{"text", "image"}
			specs.Capabilities = append(specs.Capabilities, "vision", "function_calling", "tools")

		case strings.Contains(lower, "deepseek-r1") || strings.Contains(lower, "deepseek-reasoner"):
			specs.ContextLength = 128000
			specs.MaxOutputTokens = 65536
			specs.Capabilities = append(specs.Capabilities, "reasoning", "caching")
		case strings.Contains(lower, "deepseek"):
			specs.ContextLength = 128000
			specs.MaxOutputTokens = 8192
			specs.Capabilities = append(specs.Capabilities, "function_calling", "tools", "json_mode", "caching")

		case strings.Contains(lower, "qwq") || strings.Contains(lower, "qvq"):
			specs.ContextLength = 131072
			specs.MaxOutputTokens = 32768
			specs.Capabilities = append(specs.Capabilities, "reasoning", "function_calling", "tools")
		case strings.Contains(lower, "qwen3") || strings.Contains(lower, "qwen-3"):
			specs.ContextLength = 131072
			specs.MaxOutputTokens = 16384
			specs.Capabilities = append(specs.Capabilities, "reasoning", "function_calling", "tools", "json_mode")
		case strings.Contains(lower, "qwen"):
			specs.ContextLength = 131072
			specs.MaxOutputTokens = 8192
			specs.Capabilities = append(specs.Capabilities, "function_calling", "tools", "json_mode")

		case strings.Contains(lower, "grok-4") || strings.Contains(lower, "grok-3"):
			specs.ContextLength = 131072
			specs.MaxOutputTokens = 16384
			specs.InputModalities = []string{"text", "image"}
			specs.Capabilities = append(specs.Capabilities, "vision", "function_calling", "tools", "reasoning", "structured_output")
		case strings.Contains(lower, "grok"):
			specs.ContextLength = 131072
			specs.MaxOutputTokens = 8192
			specs.Capabilities = append(specs.Capabilities, "function_calling", "tools")

		case strings.Contains(lower, "glm-4") || strings.Contains(lower, "glm-5"):
			specs.ContextLength = 128000
			specs.MaxOutputTokens = 8192
			specs.Capabilities = append(specs.Capabilities, "function_calling", "tools", "json_mode")
		case strings.Contains(lower, "kimi") || strings.Contains(lower, "moonshot"):
			specs.ContextLength = 128000
			specs.MaxOutputTokens = 16384
			specs.Capabilities = append(specs.Capabilities, "function_calling", "tools", "json_mode")
		case strings.Contains(lower, "llama-4") || strings.Contains(lower, "llama4"):
			specs.ContextLength = 131072
			specs.MaxOutputTokens = 16384
			specs.InputModalities = []string{"text", "image"}
			specs.Capabilities = append(specs.Capabilities, "vision", "function_calling", "tools")
		case strings.Contains(lower, "llama-3") || strings.Contains(lower, "llama3"):
			specs.ContextLength = 128000
			specs.MaxOutputTokens = 8192
			specs.Capabilities = append(specs.Capabilities, "function_calling", "tools")
		case strings.Contains(lower, "sonar"):
			specs.ContextLength = 128000
			specs.MaxOutputTokens = 8192
			specs.Capabilities = append(specs.Capabilities, "web_search")
		case strings.Contains(lower, "doubao") || strings.Contains(lower, "minimax") || strings.Contains(lower, "mistral") || strings.Contains(lower, "command"):
			specs.ContextLength = 128000
			specs.MaxOutputTokens = 8192
			specs.Capabilities = append(specs.Capabilities, "function_calling", "tools")
		}

		if strings.Contains(lower, "thinking") || strings.Contains(lower, "reason") || strings.Contains(lower, "-r1") {
			specs.Capabilities = append(specs.Capabilities, "reasoning")
		}
		if strings.Contains(lower, "-vl") || strings.Contains(lower, "vision") || strings.Contains(lower, "pixtral") || strings.Contains(lower, "qvq") {
			specs.InputModalities = append(specs.InputModalities, "image")
			specs.Capabilities = append(specs.Capabilities, "vision")
		}
		if strings.Contains(lower, "search") {
			specs.Capabilities = append(specs.Capabilities, "web_search")
		}
	}

	specs = model.NormalizeModelSpecs(specs)
	if vendorSpec.Name == "" && specs.ContextLength == 0 && specs.ParameterCount == "" && len(specs.Capabilities) <= 2 {
		return model.MetadataValues{}, model.Vendor{}, false
	}

	vals := model.MetadataValues{
		Description: synthesizeDescription(trimmed, vendorSpec.Name, specs, locale),
		Icon:        vendorSpec.Icon,
		Tags:        synthesizeTagsFromSpecs(specs, trimmed, locale),
		Vendor:      vendorSpec.Name,
		Endpoints:   endpoints,
		NameRule:    model.NameRuleExact,
		Status:      1,
	}
	if !specs.IsEmpty() {
		s := specs
		vals.Specs = &s
	}

	var vendor model.Vendor
	if vendorSpec.Name != "" {
		vendor = model.Vendor{
			Name:   vendorSpec.Name,
			Icon:   vendorSpec.Icon,
			Status: 1,
		}
	}
	return vals, vendor, true
}

// ============================================================================
// Multi-Source Catalog Aggregator & Resolver
// ============================================================================

func derefSpecs(p *model.ModelSpecs) model.ModelSpecs {
	if p == nil {
		return model.ModelSpecs{}
	}
	return *p
}

func mergeMetadataValues(base, incoming model.MetadataValues) model.MetadataValues {
	out := base
	if strings.TrimSpace(out.Description) == "" && strings.TrimSpace(incoming.Description) != "" {
		out.Description = incoming.Description
	}
	if strings.TrimSpace(out.Icon) == "" && strings.TrimSpace(incoming.Icon) != "" {
		out.Icon = incoming.Icon
	}
	if strings.TrimSpace(out.Tags) == "" && strings.TrimSpace(incoming.Tags) != "" {
		out.Tags = incoming.Tags
	}
	if strings.TrimSpace(out.Vendor) == "" && strings.TrimSpace(incoming.Vendor) != "" {
		out.Vendor = incoming.Vendor
	}
	if strings.TrimSpace(out.Endpoints) == "" && strings.TrimSpace(incoming.Endpoints) != "" {
		out.Endpoints = incoming.Endpoints
	}
	if out.Status == 0 && incoming.Status != 0 {
		out.Status = incoming.Status
	}

	baseSpecs := model.NormalizeModelSpecs(derefSpecs(out.Specs))
	incSpecs := model.NormalizeModelSpecs(derefSpecs(incoming.Specs))
	if !incSpecs.IsEmpty() {
		merged := model.MergeModelSpecs(baseSpecs, incSpecs, true)
		if len(baseSpecs.Capabilities) > 0 && len(incSpecs.Capabilities) > 0 {
			merged.Capabilities = append(slices.Clone(baseSpecs.Capabilities), incSpecs.Capabilities...)
		}
		if len(baseSpecs.InputModalities) > 0 && len(incSpecs.InputModalities) > 0 {
			merged.InputModalities = append(slices.Clone(baseSpecs.InputModalities), incSpecs.InputModalities...)
		}
		if len(baseSpecs.OutputModalities) > 0 && len(incSpecs.OutputModalities) > 0 {
			merged.OutputModalities = append(slices.Clone(baseSpecs.OutputModalities), incSpecs.OutputModalities...)
		}
		merged = model.NormalizeModelSpecs(merged)
		if !merged.IsEmpty() {
			out.Specs = &merged
		}
	}
	return out
}

func buildFuzzyIndexes(models map[string]sourcedMetadataEntry) (map[string]string, map[string]string) {
	keys := make([]string, 0, len(models))
	for k := range models {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	lowerIndex := make(map[string]string, len(keys))
	fuzzyIndex := make(map[string]string, len(keys))

	scoreKey := func(k string, entry sourcedMetadataEntry) int {
		score := specsRichnessScore(derefSpecs(entry.Values.Specs)) * 10
		if entry.Values.Description != "" {
			score += 5
		}
		if entry.Values.Endpoints != "" {
			score += 4
		}
		if entry.Source == syncSourceOfficial {
			score += 8
		}
		if !strings.Contains(k, "/") {
			score += 6
		}
		if !strings.Contains(k, ":") {
			score += 4
		}
		return score
	}

	for _, k := range keys {
		entry := models[k]
		lk := strings.ToLower(k)
		if prev, exists := lowerIndex[lk]; !exists || scoreKey(k, entry) > scoreKey(prev, models[prev]) {
			lowerIndex[lk] = k
		}
		ck := canonicalizeModelKey(k)
		if ck != "" {
			if prev, exists := fuzzyIndex[ck]; !exists || scoreKey(k, entry) > scoreKey(prev, models[prev]) {
				fuzzyIndex[ck] = k
			}
		}
	}
	return lowerIndex, fuzzyIndex
}

func (cat *metadataCatalog) finalizeEntry(modelName string, entry sourcedMetadataEntry) sourcedMetadataEntry {
	vals := entry.Values
	inferred, inferredVendor, hasInferred := inferLocalMetadata(modelName, cat.Locale)
	if hasInferred {
		vals = mergeMetadataValues(vals, inferred)
		if inferredVendor.Name != "" {
			ensureVendorEntry(cat.Vendors, vendorCanonicalSpec{Name: inferredVendor.Name, Icon: inferredVendor.Icon})
		}
	}
	if specs := derefSpecs(vals.Specs); !specs.IsEmpty() {
		if strings.TrimSpace(vals.Tags) == "" {
			vals.Tags = synthesizeTagsFromSpecs(specs, modelName, cat.Locale)
		}
		if strings.TrimSpace(vals.Description) == "" {
			vals.Description = synthesizeDescription(modelName, vals.Vendor, specs, cat.Locale)
		}
	}
	if strings.TrimSpace(vals.Endpoints) == "" {
		vals.Endpoints = inferDefaultEndpoints(modelName, vals.Vendor)
	}
	if vals.Vendor != "" {
		ensureVendorEntry(cat.Vendors, vendorCanonicalSpec{Name: vals.Vendor, Icon: vals.Icon})
	}
	entry.Values = vals
	return entry
}

// Resolve looks up a model in the catalog, applying fuzzy matching and optional
// offline inference when enabled by the catalog's source mode.
func (cat *metadataCatalog) Resolve(modelName string, allowFuzzy bool) (sourcedMetadataEntry, string, bool) {
	if entry, ok := cat.Models[modelName]; ok {
		if cat.FuzzyEnabled {
			return cat.finalizeEntry(modelName, entry), "", true
		}
		return entry, "", true
	}
	if !allowFuzzy || !cat.FuzzyEnabled {
		return sourcedMetadataEntry{}, "", false
	}

	tryLookup := func(candidateKey string) (string, bool) {
		if candidateKey == "" {
			return "", false
		}
		if _, ok := cat.Models[candidateKey]; ok {
			return candidateKey, true
		}
		if key, ok := cat.LowerIndex[strings.ToLower(candidateKey)]; ok {
			return key, true
		}
		return "", false
	}

	if key, ok := tryLookup(modelName); ok {
		return cat.finalizeEntry(modelName, cat.Models[key]), key, true
	}
	noTag := stripModelVariantTag(modelName)
	if noTag != modelName {
		if key, ok := tryLookup(noTag); ok {
			return cat.finalizeEntry(modelName, cat.Models[key]), key, true
		}
	}
	noPrefix := stripModelProviderPrefix(noTag)
	if noPrefix != noTag {
		if key, ok := tryLookup(noPrefix); ok {
			return cat.finalizeEntry(modelName, cat.Models[key]), key, true
		}
	}
	ck := canonicalizeModelKey(modelName)
	if ck != "" {
		if key, ok := cat.FuzzyIndex[ck]; ok {
			return cat.finalizeEntry(modelName, cat.Models[key]), key, true
		}
	}

	if cat.LocalFallback {
		if inferred, vendor, ok := inferLocalMetadata(modelName, cat.Locale); ok {
			if vendor.Name != "" {
				ensureVendorEntry(cat.Vendors, vendorCanonicalSpec{Name: vendor.Name, Icon: vendor.Icon})
			}
			return sourcedMetadataEntry{Values: inferred, Source: syncSourceLocal}, "", true
		}
	}

	return sourcedMetadataEntry{}, "", false
}

func fetchMetadataCatalogBySource(ctx context.Context, rawSource string, rawLocale string, defaultSource string) (*metadataCatalog, error) {
	resolvedLocale, validLocale := normalizeLocale(rawLocale)
	if !validLocale {
		return nil, errors.New("unsupported metadata language")
	}
	sourceName, validSource := normalizeSyncSource(rawSource, defaultSource)
	if !validSource {
		return nil, errors.New("unsupported metadata sync source")
	}

	if sourceName == syncSourceOfficial {
		src, models, vendors, err := fetchOfficialCatalog(ctx, resolvedLocale)
		if err != nil {
			return nil, err
		}
		src.Source = syncSourceOfficial
		src.SourceStatuses = []metadataSourceStatus{{Source: syncSourceOfficial, Status: "ok", Count: len(models)}}
		entries := make(map[string]sourcedMetadataEntry, len(models))
		for k, v := range models {
			entries[k] = sourcedMetadataEntry{Values: v, Source: syncSourceOfficial}
		}
		return &metadataCatalog{
			Source:        src,
			Models:        entries,
			Vendors:       vendors,
			FuzzyEnabled:  false,
			LocalFallback: false,
			Locale:        resolvedLocale,
		}, nil
	}

	if sourceName == syncSourceLocal {
		src := metadataSyncSource{
			Source:         syncSourceLocal,
			Locale:         resolvedLocale,
			Version:        fmt.Sprintf("%x", sha256.Sum256([]byte("local:"+resolvedLocale))),
			SourceStatuses: []metadataSourceStatus{{Source: syncSourceLocal, Status: "ok", Count: 0}},
		}
		return &metadataCatalog{
			Source:        src,
			Models:        make(map[string]sourcedMetadataEntry),
			Vendors:       make(map[string]model.Vendor),
			LowerIndex:    make(map[string]string),
			FuzzyIndex:    make(map[string]string),
			FuzzyEnabled:  true,
			LocalFallback: true,
			Locale:        resolvedLocale,
		}, nil
	}

	timeoutSec := common.GetEnvOrDefault("SYNC_HTTP_TIMEOUT_SECONDS", 15)
	fetchCtx, cancel := context.WithTimeout(ctx, time.Duration(timeoutSec)*time.Second)
	defer cancel()

	type partialResult struct {
		source  string
		models  map[string]model.MetadataValues
		vendors map[string]model.Vendor
		err     error
	}

	targets := []string{sourceName}
	if sourceName == syncSourceAuto {
		targets = []string{syncSourceOfficial, syncSourceModelsDev, syncSourceOpenRouter, syncSourceLiteLLM}
	}

	results := make([]partialResult, len(targets))
	var wg sync.WaitGroup
	for i, target := range targets {
		wg.Go(func() {
			var m map[string]model.MetadataValues
			var v map[string]model.Vendor
			var err error
			switch target {
			case syncSourceOfficial:
				_, m, v, err = fetchOfficialCatalog(fetchCtx, resolvedLocale)
			case syncSourceModelsDev:
				m, v, err = fetchModelsDevCatalog(fetchCtx)
			case syncSourceOpenRouter:
				m, v, err = fetchOpenRouterCatalog(fetchCtx)
			case syncSourceLiteLLM:
				m, v, err = fetchLiteLLMCatalog(fetchCtx)
			}
			results[i] = partialResult{source: target, models: m, vendors: v, err: err}
		})
	}
	wg.Wait()

	statuses := make([]metadataSourceStatus, 0, len(results)+1)
	mergedModels := make(map[string]sourcedMetadataEntry)
	mergedVendors := make(map[string]model.Vendor)
	succeeded := 0
	canonicalToPrimary := make(map[string]string)

	for _, res := range results {
		if res.err != nil {
			statuses = append(statuses, metadataSourceStatus{
				Source: res.source,
				Status: "error",
				Error:  res.err.Error(),
			})
			continue
		}
		succeeded++
		statuses = append(statuses, metadataSourceStatus{
			Source: res.source,
			Status: "ok",
			Count:  len(res.models),
		})

		for vName, vVal := range res.vendors {
			if existing, exists := mergedVendors[vName]; !exists {
				mergedVendors[vName] = vVal
			} else {
				if existing.Description == "" && vVal.Description != "" {
					existing.Description = vVal.Description
				}
				if existing.Icon == "" && vVal.Icon != "" {
					existing.Icon = vVal.Icon
				}
				mergedVendors[vName] = existing
			}
		}

		keys := make([]string, 0, len(res.models))
		for k := range res.models {
			keys = append(keys, k)
		}
		sort.Strings(keys)

		for _, k := range keys {
			val := res.models[k]
			ck := canonicalizeModelKey(k)
			if existing, exists := mergedModels[k]; exists {
				existing.Values = mergeMetadataValues(existing.Values, val)
				mergedModels[k] = existing
			} else {
				if ck != "" {
					if primaryKey, ok := canonicalToPrimary[ck]; ok && primaryKey != k {
						primary := mergedModels[primaryKey]
						primary.Values = mergeMetadataValues(primary.Values, val)
						mergedModels[primaryKey] = primary
					} else {
						canonicalToPrimary[ck] = k
					}
				}
				mergedModels[k] = sourcedMetadataEntry{
					Values: val,
					Source: res.source,
				}
			}
			if ck != "" {
				if _, exists := canonicalToPrimary[ck]; !exists {
					canonicalToPrimary[ck] = k
				}
			}
		}
	}

	if sourceName != syncSourceAuto && succeeded == 0 {
		return nil, fmt.Errorf("fetch %s metadata failed: %s", sourceName, statuses[0].Error)
	}

	if sourceName == syncSourceAuto {
		statuses = append(statuses, metadataSourceStatus{
			Source: syncSourceLocal,
			Status: "ok",
			Count:  0,
		})
	}

	lowerIndex, fuzzyIndex := buildFuzzyIndexes(mergedModels)

	modelsURL, vendorsURL := "", ""
	switch sourceName {
	case syncSourceAuto:
		modelsURL, vendorsURL = getUpstreamURLs(resolvedLocale)
	case syncSourceModelsDev:
		modelsURL = getModelsDevURL()
	case syncSourceOpenRouter:
		modelsURL = getOpenRouterURL()
	case syncSourceLiteLLM:
		modelsURL = getLiteLLMURL()
	}

	encoded, err := common.Marshal([]any{sourceName, resolvedLocale, mergedModels, mergedVendors})
	if err != nil {
		return nil, err
	}
	src := metadataSyncSource{
		Source:         sourceName,
		Locale:         resolvedLocale,
		ModelsURL:      modelsURL,
		VendorsURL:     vendorsURL,
		Version:        fmt.Sprintf("%x", sha256.Sum256(encoded)),
		SourceStatuses: statuses,
	}

	return &metadataCatalog{
		Source:        src,
		Models:        mergedModels,
		Vendors:       mergedVendors,
		LowerIndex:    lowerIndex,
		FuzzyIndex:    fuzzyIndex,
		FuzzyEnabled:  true,
		LocalFallback: sourceName == syncSourceAuto,
		Locale:        resolvedLocale,
	}, nil
}
