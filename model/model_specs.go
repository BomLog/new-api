package model

import (
	"maps"
	"slices"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const ModelMetadataSpecsOptionKey = "ModelMetadataSpecs"

// ModelSpecs stores structured technical specifications and capabilities for a
// model, persisted in the options table under ModelMetadataSpecs so all three
// supported databases (SQLite, MySQL, PostgreSQL) work without schema changes.
type ModelSpecs struct {
	ContextLength    int      `json:"context_length,omitempty"`
	MaxOutputTokens  int      `json:"max_output_tokens,omitempty"`
	KnowledgeCutoff  string   `json:"knowledge_cutoff,omitempty"`
	ReleaseDate      string   `json:"release_date,omitempty"`
	ParameterCount   string   `json:"parameter_count,omitempty"`
	InputModalities  []string `json:"input_modalities,omitempty"`
	OutputModalities []string `json:"output_modalities,omitempty"`
	Capabilities     []string `json:"capabilities,omitempty"`
}

var validModelModalities = map[string]struct{}{
	"text":  {},
	"image": {},
	"audio": {},
	"video": {},
	"file":  {},
}

var validModelCapabilities = map[string]struct{}{
	"function_calling":  {},
	"streaming":         {},
	"vision":            {},
	"json_mode":         {},
	"structured_output": {},
	"reasoning":         {},
	"tools":             {},
	"system_prompt":     {},
	"web_search":        {},
	"code_interpreter":  {},
	"caching":           {},
	"embeddings":        {},
}

var (
	modelSpecsMu  sync.RWMutex
	modelSpecsMap = make(map[string]ModelSpecs)
)

func (s ModelSpecs) IsEmpty() bool {
	return s.ContextLength <= 0 &&
		s.MaxOutputTokens <= 0 &&
		strings.TrimSpace(s.KnowledgeCutoff) == "" &&
		strings.TrimSpace(s.ReleaseDate) == "" &&
		strings.TrimSpace(s.ParameterCount) == "" &&
		len(s.InputModalities) == 0 &&
		len(s.OutputModalities) == 0 &&
		len(s.Capabilities) == 0
}

func NormalizeModelSpecs(s ModelSpecs) ModelSpecs {
	out := ModelSpecs{
		ContextLength:    max(s.ContextLength, 0),
		MaxOutputTokens:  max(s.MaxOutputTokens, 0),
		KnowledgeCutoff:  strings.TrimSpace(s.KnowledgeCutoff),
		ReleaseDate:      strings.TrimSpace(s.ReleaseDate),
		ParameterCount:   strings.TrimSpace(s.ParameterCount),
		InputModalities:  normalizeAllowedSet(s.InputModalities, validModelModalities),
		OutputModalities: normalizeAllowedSet(s.OutputModalities, validModelModalities),
		Capabilities:     normalizeAllowedSet(s.Capabilities, validModelCapabilities),
	}
	return out
}

func normalizeAllowedSet(items []string, allowed map[string]struct{}) []string {
	if len(items) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(items))
	out := make([]string, 0, len(items))
	for _, raw := range items {
		item := strings.ToLower(strings.TrimSpace(raw))
		if item == "" {
			continue
		}
		if _, ok := allowed[item]; !ok {
			continue
		}
		if _, dup := seen[item]; dup {
			continue
		}
		seen[item] = struct{}{}
		out = append(out, item)
	}
	if len(out) == 0 {
		return nil
	}
	slices.Sort(out)
	return out
}

// MergeModelSpecs merges incoming specs into base. When onlyFillEmpty is true,
// existing non-empty fields on base are preserved; otherwise non-empty fields
// from incoming replace base.
func MergeModelSpecs(base, incoming ModelSpecs, onlyFillEmpty bool) ModelSpecs {
	b := NormalizeModelSpecs(base)
	inc := NormalizeModelSpecs(incoming)

	pickInt := func(cur, next int) int {
		if onlyFillEmpty {
			if cur > 0 {
				return cur
			}
			return next
		}
		if next > 0 {
			return next
		}
		return cur
	}
	pickStr := func(cur, next string) string {
		if onlyFillEmpty {
			if cur != "" {
				return cur
			}
			return next
		}
		if next != "" {
			return next
		}
		return cur
	}
	pickSlice := func(cur, next []string) []string {
		if onlyFillEmpty {
			if len(cur) > 0 {
				return slices.Clone(cur)
			}
			return slices.Clone(next)
		}
		if len(next) > 0 {
			return slices.Clone(next)
		}
		return slices.Clone(cur)
	}

	return NormalizeModelSpecs(ModelSpecs{
		ContextLength:    pickInt(b.ContextLength, inc.ContextLength),
		MaxOutputTokens:  pickInt(b.MaxOutputTokens, inc.MaxOutputTokens),
		KnowledgeCutoff:  pickStr(b.KnowledgeCutoff, inc.KnowledgeCutoff),
		ReleaseDate:      pickStr(b.ReleaseDate, inc.ReleaseDate),
		ParameterCount:   pickStr(b.ParameterCount, inc.ParameterCount),
		InputModalities:  pickSlice(b.InputModalities, inc.InputModalities),
		OutputModalities: pickSlice(b.OutputModalities, inc.OutputModalities),
		Capabilities:     pickSlice(b.Capabilities, inc.Capabilities),
	})
}

func ModelSpecsEqual(a, b ModelSpecs) bool {
	na := NormalizeModelSpecs(a)
	nb := NormalizeModelSpecs(b)
	return na.ContextLength == nb.ContextLength &&
		na.MaxOutputTokens == nb.MaxOutputTokens &&
		na.KnowledgeCutoff == nb.KnowledgeCutoff &&
		na.ReleaseDate == nb.ReleaseDate &&
		na.ParameterCount == nb.ParameterCount &&
		slices.Equal(na.InputModalities, nb.InputModalities) &&
		slices.Equal(na.OutputModalities, nb.OutputModalities) &&
		slices.Equal(na.Capabilities, nb.Capabilities)
}

func ModelSpecs2JSONString() string {
	modelSpecsMu.RLock()
	defer modelSpecsMu.RUnlock()
	if len(modelSpecsMap) == 0 {
		return "{}"
	}
	b, err := common.Marshal(modelSpecsMap)
	if err != nil {
		return "{}"
	}
	return string(b)
}

func UpdateModelSpecsByJSONString(raw string) error {
	raw = strings.TrimSpace(raw)
	parsed := make(map[string]ModelSpecs)
	if raw != "" && raw != "{}" && raw != "null" {
		if err := common.UnmarshalJsonStr(raw, &parsed); err != nil {
			return err
		}
	}
	normalized := make(map[string]ModelSpecs, len(parsed))
	for name, specs := range parsed {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		ns := NormalizeModelSpecs(specs)
		if !ns.IsEmpty() {
			normalized[name] = ns
		}
	}
	modelSpecsMu.Lock()
	modelSpecsMap = normalized
	modelSpecsMu.Unlock()
	return nil
}

func GetModelSpecs(modelName string) (ModelSpecs, bool) {
	modelSpecsMu.RLock()
	specs, ok := modelSpecsMap[modelName]
	modelSpecsMu.RUnlock()
	if !ok {
		return ModelSpecs{}, false
	}
	return cloneModelSpecs(specs), true
}

func GetAllModelSpecs() map[string]ModelSpecs {
	modelSpecsMu.RLock()
	defer modelSpecsMu.RUnlock()
	out := make(map[string]ModelSpecs, len(modelSpecsMap))
	for k, v := range modelSpecsMap {
		out[k] = cloneModelSpecs(v)
	}
	return out
}

// ResolveModelSpecs returns calibrated specs for a concrete model name,
// falling back to its matched metadata rule name or calibrated family defaults
// when the exact model has no persisted specs yet.
func ResolveModelSpecs(modelName string, meta *Model) ModelSpecs {
	if specs, ok := GetModelSpecs(modelName); ok && !specs.IsEmpty() {
		return CalibrateModelSpecs(modelName, specs)
	}
	if meta != nil && meta.ModelName != "" && meta.ModelName != modelName {
		if specs, ok := GetModelSpecs(meta.ModelName); ok && !specs.IsEmpty() {
			return CalibrateModelSpecs(modelName, specs)
		}
	}
	return InferDefaultModelSpecs(modelName)
}

func cloneModelSpecs(s ModelSpecs) ModelSpecs {
	return ModelSpecs{
		ContextLength:    s.ContextLength,
		MaxOutputTokens:  s.MaxOutputTokens,
		KnowledgeCutoff:  s.KnowledgeCutoff,
		ReleaseDate:      s.ReleaseDate,
		ParameterCount:   s.ParameterCount,
		InputModalities:  slices.Clone(s.InputModalities),
		OutputModalities: slices.Clone(s.OutputModalities),
		Capabilities:     slices.Clone(s.Capabilities),
	}
}

func (mi *Model) ExtractSpecs() ModelSpecs {
	if mi == nil {
		return ModelSpecs{}
	}
	return NormalizeModelSpecs(ModelSpecs{
		ContextLength:    mi.ContextLength,
		MaxOutputTokens:  mi.MaxOutputTokens,
		KnowledgeCutoff:  mi.KnowledgeCutoff,
		ReleaseDate:      mi.ReleaseDate,
		ParameterCount:   mi.ParameterCount,
		InputModalities:  mi.InputModalities,
		OutputModalities: mi.OutputModalities,
		Capabilities:     mi.Capabilities,
	})
}

func (mi *Model) ApplySpecs(s ModelSpecs) {
	if mi == nil {
		return
	}
	ns := NormalizeModelSpecs(s)
	mi.ContextLength = ns.ContextLength
	mi.MaxOutputTokens = ns.MaxOutputTokens
	mi.KnowledgeCutoff = ns.KnowledgeCutoff
	mi.ReleaseDate = ns.ReleaseDate
	mi.ParameterCount = ns.ParameterCount
	mi.InputModalities = ns.InputModalities
	mi.OutputModalities = ns.OutputModalities
	mi.Capabilities = ns.Capabilities
}

func loadModelSpecsFromDB(db *gorm.DB) (map[string]ModelSpecs, error) {
	if db == nil {
		return GetAllModelSpecs(), nil
	}
	var option Option
	err := db.Session(&gorm.Session{}).Where(commonKeyCol+" = ?", ModelMetadataSpecsOptionKey).First(&option).Error
	if err != nil {
		if err == gorm.ErrRecordNotFound {
			return make(map[string]ModelSpecs), nil
		}
		return nil, err
	}
	parsed := make(map[string]ModelSpecs)
	if strings.TrimSpace(option.Value) != "" {
		if err := common.UnmarshalJsonStr(option.Value, &parsed); err != nil {
			return nil, err
		}
	}
	out := make(map[string]ModelSpecs, len(parsed))
	for k, v := range parsed {
		k = strings.TrimSpace(k)
		ns := NormalizeModelSpecs(v)
		if k != "" && !ns.IsEmpty() {
			out[k] = ns
		}
	}
	return out, nil
}

// mutateModelSpecsTx reads and persists ModelMetadataSpecs inside an active
// transaction (called under metadataTransaction) and returns the updated map so
// the caller can publish it to memory only after commit succeeds.
func mutateModelSpecsTx(tx *gorm.DB, updates map[string]ModelSpecs, deletes []string) (map[string]ModelSpecs, error) {
	if len(updates) == 0 && len(deletes) == 0 {
		return nil, nil
	}
	current, err := loadModelSpecsFromDB(tx)
	if err != nil {
		return nil, err
	}

	next := make(map[string]ModelSpecs, len(current)+len(updates))
	maps.Copy(next, current)
	for _, name := range deletes {
		delete(next, strings.TrimSpace(name))
	}
	for name, specs := range updates {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		ns := NormalizeModelSpecs(specs)
		if ns.IsEmpty() {
			delete(next, name)
		} else {
			next[name] = ns
		}
	}

	encoded, err := common.Marshal(next)
	if err != nil {
		return nil, err
	}
	row := Option{Key: ModelMetadataSpecsOptionKey}
	if err := tx.FirstOrCreate(&row, Option{Key: ModelMetadataSpecsOptionKey}).Error; err != nil {
		return nil, err
	}
	row.Value = string(encoded)
	if err := tx.Save(&row).Error; err != nil {
		return nil, err
	}
	return next, nil
}

func publishModelSpecsCache(next map[string]ModelSpecs) {
	if next == nil {
		return
	}
	copied := make(map[string]ModelSpecs, len(next))
	maps.Copy(copied, next)
	modelSpecsMu.Lock()
	modelSpecsMap = copied
	modelSpecsMu.Unlock()

	common.OptionMapRWMutex.Lock()
	if common.OptionMap != nil {
		if encoded, err := common.Marshal(copied); err == nil {
			common.OptionMap[ModelMetadataSpecsOptionKey] = string(encoded)
		}
	}
	common.OptionMapRWMutex.Unlock()
	BumpSyncTopic(SyncTopicOptions)
}
