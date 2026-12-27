package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupModelSpecsTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousMain, previousLog := common.MainDatabaseType(), common.LogDatabaseType()
	previousMaster, previousSQLite := common.IsMasterNode, common.SQLitePath
	previousRedis, previousMemory := common.RedisEnabled, common.MemoryCacheEnabled
	previousOptions := common.OptionMap
	previousSpecs := model.ModelSpecs2JSONString()

	dbPath := filepath.Join(t.TempDir(), "model_specs_test.db")
	common.IsMasterNode = false
	common.RedisEnabled, common.MemoryCacheEnabled = false, false
	common.OptionMap = map[string]string{}
	common.SQLitePath = dbPath
	t.Setenv("SQL_DSN", "local")
	t.Setenv("LOG_SQL_DSN", "")

	require.NoError(t, model.InitDB())
	db := model.DB
	model.LOG_DB = db
	require.NoError(t, db.AutoMigrate(&model.Model{}, &model.Vendor{}, &model.Channel{}, &model.Ability{}, &model.Option{}, &model.User{}, &model.AuditLog{}))
	require.NoError(t, model.UpdateModelSpecsByJSONString("{}"))

	t.Cleanup(func() {
		_ = model.UpdateModelSpecsByJSONString(previousSpecs)
		common.OptionMap = previousOptions
		common.IsMasterNode, common.SQLitePath = previousMaster, previousSQLite
		common.RedisEnabled, common.MemoryCacheEnabled = previousRedis, previousMemory
		common.SetDatabaseTypes(previousMain, previousLog)
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
		model.DB, model.LOG_DB = previousDB, previousLogDB
		if previousDB != nil {
			model.RefreshPricing()
		}
	})
	return db
}

func TestCanonicalModelKeyAndParamCount(t *testing.T) {
	cases := []struct {
		input string
		want  string
	}{
		{"openai/gpt-4o-2024-11-20", "gpt-4o"},
		{"anthropic/claude-3.5-sonnet:thinking", "claude-3-5-sonnet"},
		{"bedrock/anthropic.claude-sonnet-4-5-20250929", "claude-sonnet-4-5"},
		{"google/gemini-2.5-pro-preview-05-06", "gemini-2-5-pro"},
		{"deepseek/deepseek-r1:free", "deepseek-r1"},
		{"gpt-4o-mini-2024-07-18", "gpt-4o-mini"},
	}
	for _, tc := range cases {
		assert.Equal(t, tc.want, canonicalizeModelKey(tc.input), "input=%s", tc.input)
	}

	assert.Equal(t, "235B-A22B", extractParameterCount("qwen/qwen3-235b-a22b"))
	assert.Equal(t, "70B", extractParameterCount("meta-llama/llama-3.3-70b-instruct"))
	assert.Equal(t, "", extractParameterCount("gpt-4o"))
}

func TestModelEnrichMultiSourceFuzzyAndPricingExposure(t *testing.T) {
	db := setupModelSpecsTestDB(t)

	// 1. Seed mocked upstream servers: official, models.dev, openrouter (failing 503 to verify tolerance), litellm
	officialSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "vendors.json") {
			encoded, _ := common.Marshal([]upstreamVendor{{Name: "OpenAI", Icon: "OpenAI", Status: 1}})
			_, _ = w.Write(encoded)
			return
		}
		encoded, _ := common.Marshal([]upstreamModel{
			{
				ModelName:   "gpt-4o",
				Description: "OpenAI 官方多模态旗舰模型",
				VendorName:  "OpenAI",
				Icon:        "OpenAI",
				Tags:        "多模态,通用",
				Status:      1,
				Endpoints:   []byte(`["openai","openai-response"]`),
			},
		})
		_, _ = w.Write(encoded)
	}))
	defer officialSrv.Close()

	modelsDevSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		payload := map[string]any{
			"openai": map[string]any{
				"id":   "openai",
				"name": "OpenAI",
				"models": map[string]any{
					"gpt-4o": map[string]any{
						"id":                "gpt-4o",
						"name":              "GPT-4o",
						"attachment":        true,
						"reasoning":         false,
						"tool_call":         true,
						"structured_output": true,
						"knowledge":         "2023-10",
						"release_date":      "2024-05-13",
						"modalities": map[string]any{
							"input":  []string{"text", "image"},
							"output": []string{"text"},
						},
						"limit": map[string]any{
							"context": 128000,
							"output":  16384,
						},
					},
				},
			},
			"anthropic": map[string]any{
				"id":   "anthropic",
				"name": "Anthropic",
				"models": map[string]any{
					"claude-sonnet-4-5": map[string]any{
						"id":                "claude-sonnet-4-5",
						"name":              "Claude Sonnet 4.5",
						"attachment":        true,
						"reasoning":         true,
						"tool_call":         true,
						"structured_output": true,
						"knowledge":         "2025-07",
						"release_date":      "2025-09-29",
						"modalities": map[string]any{
							"input":  []string{"text", "image", "pdf"},
							"output": []string{"text"},
						},
						"limit": map[string]any{
							"context": 200000,
							"output":  64000,
						},
					},
				},
			},
		}
		encoded, _ := common.Marshal(payload)
		_, _ = w.Write(encoded)
	}))
	defer modelsDevSrv.Close()

	// Intentionally return 503 on OpenRouter to prove auto mode degrades gracefully.
	openRouterSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer openRouterSrv.Close()

	litellmSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		payload := map[string]any{
			"sample_spec": map[string]any{"max_tokens": 100},
			"gpt-4o": map[string]any{
				"litellm_provider":        "openai",
				"mode":                    "chat",
				"max_input_tokens":        128000,
				"max_output_tokens":       16384,
				"supports_vision":         true,
				"supports_prompt_caching": true,
				"supports_web_search":     true,
			},
		}
		encoded, _ := common.Marshal(payload)
		_, _ = w.Write(encoded)
	}))
	defer litellmSrv.Close()

	t.Setenv("SYNC_UPSTREAM_BASE", officialSrv.URL)
	t.Setenv("SYNC_MODELS_DEV_URL", modelsDevSrv.URL)
	t.Setenv("SYNC_OPENROUTER_URL", openRouterSrv.URL)
	t.Setenv("SYNC_LITELLM_URL", litellmSrv.URL)
	t.Setenv("SYNC_HTTP_RETRY", "1")

	// 2. Seed site state:
	// - Channel with 3 missing models:
	//   (a) "openai/gpt-4o-2024-11-20" -> fuzzy matches gpt-4o across official + models.dev + litellm
	//   (b) "claude-sonnet-4-5-20250929" -> fuzzy matches claude-sonnet-4-5 from models.dev
	//   (c) "qwen3-235b-a22b" -> local offline inference fallback with parameter_count=235B-A22B
	// - Existing sparse model "gpt-4o" with hand-edited Description (must be preserved when only_fill_empty=true)
	// - Existing blocked model "gpt-4o-blocked" with SyncOfficial=0 (must be skipped in bulk enrich)
	ch := model.Channel{
		Name:   "Multi-Source Test Channel",
		Type:   1,
		Key:    "sk-test",
		Group:  "default",
		Status: common.ChannelStatusEnabled,
		Models: "openai/gpt-4o-2024-11-20,claude-sonnet-4-5-20250929,qwen3-235b-a22b,gpt-4o",
	}
	require.NoError(t, ch.Insert())

	sparseExisting := &model.Model{
		ModelName:    "gpt-4o",
		Description:  "管理员手工编写的简介",
		Status:       1,
		SyncOfficial: 1,
	}
	require.NoError(t, sparseExisting.Insert())

	blockedModel := &model.Model{
		ModelName:    "gpt-4o-blocked",
		Description:  "禁止自动同步",
		Status:       1,
		SyncOfficial: 0,
	}
	require.NoError(t, blockedModel.Insert())

	// 3. Dry-run preview via POST /api/models/enrich_missing
	var dryResp struct {
		Success bool
		Data    enrichMissingResponse
	}
	rec := modelManagementRequest(t, EnrichMissingModelsMeta, http.MethodPost, "/api/models/enrich_missing", map[string]any{
		"source":          "auto",
		"locale":          "zh",
		"dry_run":         true,
		"only_fill_empty": true,
	}, &dryResp)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, dryResp.Success)
	assert.True(t, dryResp.Data.DryRun)
	assert.ElementsMatch(t, []string{"openai/gpt-4o-2024-11-20", "claude-sonnet-4-5-20250929", "qwen3-235b-a22b"}, dryResp.Data.CreatedModels)
	assert.Equal(t, []string{"gpt-4o"}, dryResp.Data.UpdatedModels)
	assert.NotContains(t, dryResp.Data.UpdatedModels, "gpt-4o-blocked")

	// Verify openrouter failure was captured gracefully in source_statuses
	statusBySource := make(map[string]metadataSourceStatus)
	for _, st := range dryResp.Data.SourceStatuses {
		statusBySource[st.Source] = st
	}
	assert.Equal(t, "ok", statusBySource[syncSourceOfficial].Status)
	assert.Equal(t, "ok", statusBySource[syncSourceModelsDev].Status)
	assert.Equal(t, "error", statusBySource[syncSourceOpenRouter].Status)
	assert.Equal(t, "ok", statusBySource[syncSourceLiteLLM].Status)
	assert.Equal(t, "ok", statusBySource[syncSourceLocal].Status)

	// Verify dry_run wrote nothing to DB
	var modelCount int64
	require.NoError(t, db.Model(&model.Model{}).Count(&modelCount).Error)
	assert.EqualValues(t, 2, modelCount)

	// 4. Apply enrichment (dry_run: false)
	var applyResp struct {
		Success bool
		Data    enrichMissingResponse
	}
	rec = modelManagementRequest(t, EnrichMissingModelsMeta, http.MethodPost, "/api/models/enrich_missing", map[string]any{
		"source":          "auto",
		"locale":          "zh",
		"dry_run":         false,
		"only_fill_empty": true,
	}, &applyResp)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, applyResp.Success)
	assert.ElementsMatch(t, []string{"openai/gpt-4o-2024-11-20", "claude-sonnet-4-5-20250929", "qwen3-235b-a22b"}, applyResp.Data.CreatedModels)
	assert.Equal(t, []string{"gpt-4o"}, applyResp.Data.UpdatedModels)
	assert.ElementsMatch(t, []string{"OpenAI", "Anthropic", "Qwen"}, applyResp.Data.CreatedVendors)

	// Verify existing sparse model preserved hand-edited Description while receiving specs & caching/web_search from merged sources!
	var savedGPT4o model.Model
	require.NoError(t, db.Where("model_name = ?", "gpt-4o").First(&savedGPT4o).Error)
	assert.Equal(t, "管理员手工编写的简介", savedGPT4o.Description)
	assert.Equal(t, "OpenAI", savedGPT4o.Icon)
	assert.Equal(t, "多模态,通用", savedGPT4o.Tags)
	gptSpecs, hasSpecs := model.GetModelSpecs("gpt-4o")
	require.True(t, hasSpecs)
	assert.Equal(t, 128000, gptSpecs.ContextLength)
	assert.Equal(t, 16384, gptSpecs.MaxOutputTokens)
	assert.Equal(t, "2023-10", gptSpecs.KnowledgeCutoff)
	assert.Contains(t, gptSpecs.Capabilities, "vision")
	assert.Contains(t, gptSpecs.Capabilities, "function_calling")
	assert.Contains(t, gptSpecs.Capabilities, "caching")
	assert.Contains(t, gptSpecs.Capabilities, "web_search")

	// Verify fuzzy-matched Claude model persisted full specs
	claudeSpecs, ok := model.GetModelSpecs("claude-sonnet-4-5-20250929")
	require.True(t, ok)
	assert.Equal(t, 200000, claudeSpecs.ContextLength)
	assert.Equal(t, 64000, claudeSpecs.MaxOutputTokens)
	assert.Equal(t, "2025-07", claudeSpecs.KnowledgeCutoff)
	assert.Equal(t, "2025-09-29", claudeSpecs.ReleaseDate)
	assert.Contains(t, claudeSpecs.InputModalities, "file")
	assert.Contains(t, claudeSpecs.Capabilities, "reasoning")

	// Verify offline-inferred Qwen model extracted parameter_count
	qwenSpecs, ok := model.GetModelSpecs("qwen3-235b-a22b")
	require.True(t, ok)
	assert.Equal(t, "235B-A22B", qwenSpecs.ParameterCount)
	assert.Equal(t, 131072, qwenSpecs.ContextLength)

	// 5. Verify Model Square (/api/pricing) exposes all structured spec fields!
	model.RefreshPricing()
	pricingList := model.GetPricing()
	pricingByName := make(map[string]model.Pricing, len(pricingList))
	for _, p := range pricingList {
		pricingByName[p.ModelName] = p
	}
	require.Contains(t, pricingByName, "claude-sonnet-4-5-20250929")
	cp := pricingByName["claude-sonnet-4-5-20250929"]
	assert.Equal(t, 200000, cp.ContextLength)
	assert.Equal(t, 64000, cp.MaxOutputTokens)
	assert.Equal(t, "2025-07", cp.KnowledgeCutoff)
	assert.Equal(t, "2025-09-29", cp.ReleaseDate)
	assert.Contains(t, cp.Capabilities, "reasoning")

	// 6. Verify SyncUpstreamPreview with source=auto handles structured specs diff cleanly without panic
	var previewResp struct {
		Success bool
		Data    struct {
			Source     metadataSyncSource
			Candidates []metadataSyncCandidate
		}
	}
	rec = modelManagementRequest(t, SyncUpstreamPreview, http.MethodGet, "/api/models/sync_upstream/preview?source=auto&locale=zh", nil, &previewResp)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, previewResp.Success)
	assert.Equal(t, syncSourceAuto, previewResp.Data.Source.Source)

	// 7. Verify explicit single-model dry-run auto-fill works even for sync_official=0 models
	var singleFill struct {
		Success bool
		Data    enrichMissingResponse
	}
	rec = modelManagementRequest(t, EnrichMissingModelsMeta, http.MethodPost, "/api/models/enrich_missing", map[string]any{
		"source":          "local",
		"locale":          "en",
		"dry_run":         true,
		"only_fill_empty": false,
		"model_names":     []string{"gpt-4o-blocked"},
	}, &singleFill)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, singleFill.Success)
	require.Len(t, singleFill.Data.Items, 1)
	assert.Equal(t, "OpenAI", singleFill.Data.Items[0].Values.Vendor)
	require.NotNil(t, singleFill.Data.Items[0].Values.Specs)
	assert.Equal(t, 128000, singleFill.Data.Items[0].Values.Specs.ContextLength)
}

func TestModelSpecsCalibrationMatchesCurrentModelCapabilities(t *testing.T) {
	// 1. Polluted o3-mini must strip false vision & image/file modalities and stale "视觉" tag.
	o3Mini := model.CalibrateModelSpecs("o3-mini", model.ModelSpecs{
		ContextLength:   200000,
		MaxOutputTokens: 100000,
		InputModalities: []string{"text", "image", "file"},
		Capabilities:    []string{"reasoning", "vision", "function_calling", "tools"},
	})
	assert.Contains(t, o3Mini.Capabilities, "reasoning")
	assert.Contains(t, o3Mini.Capabilities, "function_calling")
	assert.NotContains(t, o3Mini.Capabilities, "vision")
	assert.Equal(t, []string{"text"}, o3Mini.InputModalities)
	assert.Equal(t, "推理,工具调用", model.CalibrateModelTags("推理,视觉,工具调用", o3Mini))

	// 2. Polluted deepseek-chat must strip false reasoning/vision and clamp bogus 1M/384K limits.
	dsChat := model.CalibrateModelSpecs("deepseek-chat", model.ModelSpecs{
		ContextLength:   1000000,
		MaxOutputTokens: 384000,
		InputModalities: []string{"text", "image"},
		Capabilities:    []string{"reasoning", "vision", "function_calling", "tools"},
	})
	assert.Equal(t, 128000, dsChat.ContextLength)
	assert.Equal(t, 8192, dsChat.MaxOutputTokens)
	assert.NotContains(t, dsChat.Capabilities, "reasoning")
	assert.NotContains(t, dsChat.Capabilities, "vision")
	assert.Contains(t, dsChat.Capabilities, "function_calling")
	assert.Contains(t, dsChat.Capabilities, "caching")

	// 3. Current flagship families infer accurate capabilities out of the box.
	cases := []struct {
		modelName      string
		wantCaps       []string
		forbidCaps     []string
		wantMinContext int
	}{
		{
			modelName:      "claude-haiku-4-5",
			wantCaps:       []string{"reasoning", "vision", "function_calling", "caching"},
			wantMinContext: 200000,
		},
		{
			modelName:      "claude-opus-4-6",
			wantCaps:       []string{"reasoning", "vision", "function_calling", "caching"},
			wantMinContext: 1000000,
		},
		{
			modelName:      "gpt-5",
			wantCaps:       []string{"reasoning", "vision", "function_calling", "web_search"},
			wantMinContext: 400000,
		},
		{
			modelName:      "gpt-5-chat-latest",
			wantCaps:       []string{"vision", "function_calling", "caching"},
			forbidCaps:     []string{"reasoning"},
			wantMinContext: 128000,
		},
		{
			modelName:      "o1-mini",
			wantCaps:       []string{"reasoning"},
			forbidCaps:     []string{"vision", "tools", "function_calling"},
			wantMinContext: 128000,
		},
		{
			modelName:      "gemini-2.5-pro",
			wantCaps:       []string{"reasoning", "vision", "web_search", "code_interpreter"},
			wantMinContext: 1048576,
		},
		{
			modelName:      "gemini-2.0-flash",
			wantCaps:       []string{"vision", "function_calling", "web_search"},
			forbidCaps:     []string{"reasoning"},
			wantMinContext: 1048576,
		},
		{
			modelName:  "gemini-2.5-flash-image",
			wantCaps:   []string{"vision"},
			forbidCaps: []string{"reasoning", "tools", "function_calling"},
		},
		{
			modelName:      "deepseek-reasoner",
			wantCaps:       []string{"reasoning", "function_calling", "caching"},
			forbidCaps:     []string{"vision"},
			wantMinContext: 128000,
		},
		{
			modelName:      "qwen3-coder-plus",
			wantCaps:       []string{"function_calling", "tools"},
			forbidCaps:     []string{"reasoning", "vision"},
			wantMinContext: 262144,
		},
		{
			modelName:      "qwen-max",
			wantCaps:       []string{"function_calling", "structured_output", "caching"},
			forbidCaps:     []string{"reasoning", "vision"},
			wantMinContext: 131072,
		},
		{
			modelName:      "grok-3",
			wantCaps:       []string{"function_calling", "web_search"},
			forbidCaps:     []string{"reasoning", "vision"},
			wantMinContext: 131072,
		},
		{
			modelName:      "grok-3-mini",
			wantCaps:       []string{"reasoning", "function_calling"},
			forbidCaps:     []string{"vision"},
			wantMinContext: 131072,
		},
		{
			modelName:      "grok-4",
			wantCaps:       []string{"reasoning", "vision", "web_search"},
			wantMinContext: 256000,
		},
		{
			modelName:      "glm-4.5",
			wantCaps:       []string{"reasoning", "function_calling"},
			forbidCaps:     []string{"vision"},
			wantMinContext: 128000,
		},
		{
			modelName:      "kimi-k2.5",
			wantCaps:       []string{"reasoning", "vision", "function_calling"},
			wantMinContext: 262144,
		},
		{
			modelName:      "kimi-k2-thinking",
			wantCaps:       []string{"reasoning", "function_calling"},
			forbidCaps:     []string{"vision"},
			wantMinContext: 262144,
		},
		{
			modelName:      "minimax-m2",
			wantCaps:       []string{"reasoning", "function_calling"},
			forbidCaps:     []string{"vision"},
			wantMinContext: 204800,
		},
		{
			modelName:      "doubao-seed-1.6",
			wantCaps:       []string{"reasoning", "vision", "function_calling"},
			wantMinContext: 256000,
		},
	}

	for _, tc := range cases {
		specs := model.InferDefaultModelSpecs(tc.modelName)
		for _, want := range tc.wantCaps {
			assert.Contains(t, specs.Capabilities, want, "model=%s missing capability %s", tc.modelName, want)
		}
		for _, forbid := range tc.forbidCaps {
			assert.NotContains(t, specs.Capabilities, forbid, "model=%s should not have capability %s", tc.modelName, forbid)
		}
		if tc.wantMinContext > 0 {
			assert.GreaterOrEqual(t, specs.ContextLength, tc.wantMinContext, "model=%s context length", tc.modelName)
		}
	}

	// 4. Gemini 2.0 Flash with slightly under-reported 990K context is calibrated to 1M.
	g20 := model.CalibrateModelSpecs("gemini-2.0-flash", model.ModelSpecs{ContextLength: 990000})
	assert.Equal(t, 1048576, g20.ContextLength)
}

func TestEnrichMissingModelsMetaInputLimits(t *testing.T) {
	tooMany := make([]string, maxEnrichModelNames+1)
	for i := range tooMany {
		tooMany[i] = fmt.Sprintf("model-%d", i)
	}
	var resp map[string]any
	rec := modelManagementRequest(t, EnrichMissingModelsMeta, http.MethodPost, "/api/models/enrich_missing", map[string]any{
		"source":      "local",
		"dry_run":     true,
		"model_names": tooMany,
	}, &resp)
	assert.Equal(t, http.StatusBadRequest, rec.Code)

	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.POST("/api/models/enrich_missing", EnrichMissingModelsMeta)
	oversized := `{"source":"local","locale":"` + strings.Repeat("x", int(maxEnrichMissingBodyBytes)+128) + `"}`
	req := httptest.NewRequest(http.MethodPost, "/api/models/enrich_missing", strings.NewReader(oversized))
	req.Header.Set("Content-Type", "application/json")
	recLarge := httptest.NewRecorder()
	r.ServeHTTP(recLarge, req)
	assert.Equal(t, http.StatusRequestEntityTooLarge, recLarge.Code)
}
