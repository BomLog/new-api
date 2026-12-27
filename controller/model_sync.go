package controller

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand"
	"net"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// 上游地址
const (
	upstreamModelsURL  = "https://basellm.github.io/llm-metadata/api/newapi/models.json"
	upstreamVendorsURL = "https://basellm.github.io/llm-metadata/api/newapi/vendors.json"
)

func normalizeLocale(locale string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(locale)) {
	case "", "zh", "zh-cn":
		return "zh", true
	case "en":
		return "en", true
	case "ja":
		return "ja", true
	default:
		return "", false
	}
}

func getUpstreamBase() string {
	return common.GetEnvOrDefaultString("SYNC_UPSTREAM_BASE", "https://basellm.github.io/llm-metadata")
}

func getUpstreamURLs(locale string) (modelsURL, vendorsURL string) {
	base := strings.TrimRight(getUpstreamBase(), "/")
	if l, ok := normalizeLocale(locale); ok && l != "" {
		return fmt.Sprintf("%s/api/i18n/%s/newapi/models.json", base, l),
			fmt.Sprintf("%s/api/i18n/%s/newapi/vendors.json", base, l)
	}
	return fmt.Sprintf("%s/api/newapi/models.json", base), fmt.Sprintf("%s/api/newapi/vendors.json", base)
}

type upstreamEnvelope[T any] struct {
	Success bool   `json:"success"`
	Message string `json:"message"`
	Data    []T    `json:"data"`
}

type upstreamModel struct {
	Description string          `json:"description"`
	Endpoints   json.RawMessage `json:"endpoints"`
	Icon        string          `json:"icon"`
	ModelName   string          `json:"model_name"`
	NameRule    int             `json:"name_rule"`
	Status      int             `json:"status"`
	Tags        string          `json:"tags"`
	VendorName  string          `json:"vendor_name"`
}

type upstreamVendor struct {
	Description string `json:"description"`
	Icon        string `json:"icon"`
	Name        string `json:"name"`
	Status      int    `json:"status"`
}

var (
	etagCache  = make(map[string]string)
	bodyCache  = make(map[string][]byte)
	cacheMutex sync.RWMutex
)

func newHTTPClient() *http.Client {
	timeoutSec := common.GetEnvOrDefault("SYNC_HTTP_TIMEOUT_SECONDS", 10)
	dialer := &net.Dialer{Timeout: time.Duration(timeoutSec) * time.Second}
	transport := &http.Transport{
		MaxIdleConns:          100,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   time.Duration(timeoutSec) * time.Second,
		ExpectContinueTimeout: 1 * time.Second,
		ResponseHeaderTimeout: time.Duration(timeoutSec) * time.Second,
	}
	if common.TLSInsecureSkipVerify {
		transport.TLSClientConfig = common.InsecureTLSConfig.Clone()
	}
	transport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, _, err := net.SplitHostPort(addr)
		if err != nil {
			host = addr
		}
		if strings.HasSuffix(host, "github.io") {
			if conn, err := dialer.DialContext(ctx, "tcp4", addr); err == nil {
				return conn, nil
			}
			return dialer.DialContext(ctx, "tcp6", addr)
		}
		return dialer.DialContext(ctx, network, addr)
	}
	return &http.Client{Transport: transport}
}

var (
	httpClientOnce sync.Once
	httpClient     *http.Client
)

func getHTTPClient() *http.Client {
	httpClientOnce.Do(func() {
		httpClient = newHTTPClient()
	})
	return httpClient
}

func fetchJSON[T any](ctx context.Context, url string, out *upstreamEnvelope[T]) error {
	var lastErr error
	attempts := max(common.GetEnvOrDefault("SYNC_HTTP_RETRY", 3), 1)
	baseDelay := 200 * time.Millisecond
	maxMB := common.GetEnvOrDefault("SYNC_HTTP_MAX_MB", 10)
	maxBytes := int64(maxMB) << 20
	for attempt := 0; attempt < attempts; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return err
		}
		// ETag conditional request
		cacheMutex.RLock()
		if et := etagCache[url]; et != "" {
			req.Header.Set("If-None-Match", et)
		}
		cacheMutex.RUnlock()

		resp, err := getHTTPClient().Do(req)
		if err != nil {
			lastErr = err
			// backoff with jitter
			sleep := baseDelay * time.Duration(1<<attempt)
			jitter := time.Duration(rand.Intn(150)) * time.Millisecond
			time.Sleep(sleep + jitter)
			continue
		}
		func() {
			defer resp.Body.Close()
			switch resp.StatusCode {
			case http.StatusOK:
				// read body into buffer for caching and flexible decode
				limited := io.LimitReader(resp.Body, maxBytes+1)
				buf, err := io.ReadAll(limited)
				if err != nil {
					lastErr = err
					return
				}
				if int64(len(buf)) > maxBytes {
					lastErr = errors.New("upstream metadata exceeds size limit")
					return
				}
				// cache body and ETag
				cacheMutex.Lock()
				if et := resp.Header.Get("ETag"); et != "" {
					etagCache[url] = et
				}
				bodyCache[url] = buf
				cacheMutex.Unlock()

				// Try decode as envelope first
				if err := common.Unmarshal(buf, out); err != nil {
					// Try decode as pure array
					var arr []T
					if err2 := common.Unmarshal(buf, &arr); err2 != nil {
						lastErr = err
						return
					}
					out.Success = true
					out.Data = arr
					out.Message = ""
				} else {
					if !out.Success && len(out.Data) == 0 && out.Message == "" {
						out.Success = true
					}
				}
				lastErr = nil
			case http.StatusNotModified:
				// use cache
				cacheMutex.RLock()
				buf := bodyCache[url]
				cacheMutex.RUnlock()
				if len(buf) == 0 {
					lastErr = errors.New("cache miss for 304 response")
					return
				}
				if err := common.Unmarshal(buf, out); err != nil {
					var arr []T
					if err2 := common.Unmarshal(buf, &arr); err2 != nil {
						lastErr = err
						return
					}
					out.Success = true
					out.Data = arr
					out.Message = ""
				} else {
					if !out.Success && len(out.Data) == 0 && out.Message == "" {
						out.Success = true
					}
				}
				lastErr = nil
			default:
				lastErr = errors.New(resp.Status)
			}
		}()
		if lastErr == nil {
			return nil
		}
		sleep := baseDelay * time.Duration(1<<attempt)
		jitter := time.Duration(rand.Intn(150)) * time.Millisecond
		time.Sleep(sleep + jitter)
	}
	return lastErr
}

type metadataSyncSource struct {
	Source         string                 `json:"source,omitempty"`
	Locale         string                 `json:"locale"`
	ModelsURL      string                 `json:"models_url,omitempty"`
	VendorsURL     string                 `json:"vendors_url,omitempty"`
	Version        string                 `json:"version"`
	SourceStatuses []metadataSourceStatus `json:"source_statuses,omitempty"`
}

type metadataSyncField struct {
	Field    string `json:"field"`
	Local    any    `json:"local"`
	Upstream any    `json:"upstream"`
}

type metadataSyncCandidate struct {
	ModelName      string                `json:"model_name"`
	Kind           string                `json:"kind"`
	Scope          string                `json:"scope"`
	RecordVersion  string                `json:"record_version"`
	Fields         []metadataSyncField   `json:"fields"`
	Upstream       *model.MetadataValues `json:"upstream,omitempty"`
	VendorToCreate string                `json:"vendor_to_create,omitempty"`
	MatchedSource  string                `json:"matched_source,omitempty"`
	MatchedFrom    string                `json:"matched_from,omitempty"`
}

func fetchOfficialCatalog(ctx context.Context, resolved string) (metadataSyncSource, map[string]model.MetadataValues, map[string]model.Vendor, error) {
	modelsURL, vendorsURL := getUpstreamURLs(resolved)
	source := metadataSyncSource{Locale: resolved, ModelsURL: modelsURL, VendorsURL: vendorsURL}
	reqCtx, cancel := context.WithTimeout(ctx, time.Duration(common.GetEnvOrDefault("SYNC_HTTP_TIMEOUT_SECONDS", 15))*time.Second)
	defer cancel()
	var modelsEnv upstreamEnvelope[upstreamModel]
	var vendorsEnv upstreamEnvelope[upstreamVendor]
	var modelsErr, vendorsErr error
	var wg sync.WaitGroup
	wg.Go(func() { modelsErr = fetchJSON(reqCtx, modelsURL, &modelsEnv) })
	wg.Go(func() { vendorsErr = fetchJSON(reqCtx, vendorsURL, &vendorsEnv) })
	wg.Wait()
	if modelsErr != nil {
		return source, nil, nil, fmt.Errorf("fetch models (%s, %s): %w", resolved, modelsURL, modelsErr)
	}
	if vendorsErr != nil {
		return source, nil, nil, fmt.Errorf("fetch vendors (%s, %s): %w", resolved, vendorsURL, vendorsErr)
	}
	if !modelsEnv.Success || !vendorsEnv.Success {
		return source, nil, nil, errors.New("upstream metadata source reported failure")
	}
	models := make(map[string]model.MetadataValues)
	vendors := make(map[string]model.Vendor)
	for _, vendor := range vendorsEnv.Data {
		vendor.Name = strings.TrimSpace(vendor.Name)
		if vendor.Name == "" {
			continue
		}
		vendors[vendor.Name] = model.Vendor{Name: vendor.Name, Description: vendor.Description, Icon: vendor.Icon, Status: vendor.Status}
	}
	for _, item := range modelsEnv.Data {
		if strings.TrimSpace(item.ModelName) == "" {
			continue
		}
		endpoints := ""
		if len(item.Endpoints) > 0 && string(item.Endpoints) != "null" {
			if err := common.Unmarshal(item.Endpoints, &endpoints); err != nil {
				endpoints = string(item.Endpoints)
			}
		}
		values := model.MetadataValues{Description: item.Description, Icon: item.Icon, Tags: item.Tags, Vendor: strings.TrimSpace(item.VendorName), Endpoints: endpoints, NameRule: item.NameRule, Status: item.Status}
		if err := model.ValidateMetadataValues(values); err != nil {
			return source, nil, nil, fmt.Errorf("model %s: %w", item.ModelName, err)
		}
		if _, duplicate := models[item.ModelName]; duplicate {
			return source, nil, nil, fmt.Errorf("duplicate upstream model: %s", item.ModelName)
		}
		models[item.ModelName] = values
	}
	encoded, err := common.Marshal([]any{source.Locale, models, vendors})
	if err != nil {
		return source, nil, nil, err
	}
	source.Version = fmt.Sprintf("%x", sha256.Sum256(encoded))
	return source, models, vendors, nil
}

func SyncUpstreamPreview(c *gin.Context) {
	catalog, err := fetchMetadataCatalogBySource(c.Request.Context(), c.Query("source"), c.Query("locale"), syncSourceOfficial)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	locals, vendors, err := model.GetMetadataSyncState(model.DB)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	missing, err := model.GetMissingModels()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	siteNames := make(map[string]bool)
	allNames := make(map[string]bool)
	for name := range locals {
		siteNames[name] = true
		allNames[name] = true
	}
	for _, name := range missing {
		siteNames[name] = true
		allNames[name] = true
	}
	for name := range catalog.Models {
		allNames[name] = true
	}
	names := make([]string, 0, len(allNames))
	for name := range allNames {
		names = append(names, name)
	}
	sort.Strings(names)
	vendorByID := make(map[int]*model.Vendor)
	for _, vendor := range vendors {
		vendorByID[vendor.Id] = vendor
	}
	candidates := make([]metadataSyncCandidate, 0, len(names))
	for _, name := range names {
		candidate := metadataSyncCandidate{ModelName: name, Scope: "catalog", Kind: "create", Fields: []metadataSyncField{}}
		if siteNames[name] {
			candidate.Scope = "site"
		}
		local := locals[name]
		resolvedEntry, matchedFrom, found := catalog.Resolve(name, siteNames[name])
		if !found {
			candidate.Kind = "missing_upstream"
			candidates = append(candidates, candidate)
			continue
		}
		up := resolvedEntry.Values
		candidate.Upstream = &up
		candidate.MatchedSource = resolvedEntry.Source
		if matchedFrom != "" && matchedFrom != name {
			candidate.MatchedFrom = matchedFrom
		}
		var localVendor *model.Vendor
		if local != nil {
			localVendor = vendorByID[local.VendorID]
		}
		candidate.RecordVersion = model.MetadataRecordVersion(local, localVendor, model.FindMetadataVendor(vendors, up.Vendor))
		if local != nil && local.SyncOfficial == 0 {
			candidate.Kind = "blocked"
			candidates = append(candidates, candidate)
			continue
		}
		if up.Vendor != "" && model.FindMetadataVendor(vendors, up.Vendor) == nil {
			if _, exists := catalog.Vendors[up.Vendor]; !exists {
				candidate.Kind = "missing_vendor"
				candidates = append(candidates, candidate)
				continue
			}
			candidate.VendorToCreate = up.Vendor
		}
		localValues := model.MetadataValues{}
		var localSpecs model.ModelSpecs
		if local != nil {
			candidate.Kind = "update"
			localSpecs, _ = model.GetModelSpecs(name)
			localValues = model.MetadataValues{
				Description: local.Description,
				Icon:        local.Icon,
				Tags:        local.Tags,
				Endpoints:   local.Endpoints,
				NameRule:    local.NameRule,
				Status:      local.Status,
			}
			if !localSpecs.IsEmpty() {
				ls := localSpecs
				localValues.Specs = &ls
			}
			if localVendor != nil {
				localValues.Vendor = localVendor.Name
			}
		}
		localRaw, _ := common.Marshal(localValues)
		upRaw, _ := common.Marshal(up)
		var localFields, upFields map[string]any
		_ = common.Unmarshal(localRaw, &localFields)
		_ = common.Unmarshal(upRaw, &upFields)
		upSpecs := model.NormalizeModelSpecs(derefSpecs(up.Specs))
		for _, field := range model.MetadataSyncFields {
			if field == "specs" {
				if local == nil {
					if !upSpecs.IsEmpty() {
						candidate.Fields = append(candidate.Fields, metadataSyncField{
							Field:    "specs",
							Local:    nil,
							Upstream: upSpecs,
						})
					}
					continue
				}
				if !model.ModelSpecsEqual(localSpecs, upSpecs) {
					var localOut, upOut any
					if !localSpecs.IsEmpty() {
						localOut = localSpecs
					}
					if !upSpecs.IsEmpty() {
						upOut = upSpecs
					}
					candidate.Fields = append(candidate.Fields, metadataSyncField{
						Field:    "specs",
						Local:    localOut,
						Upstream: upOut,
					})
				}
				continue
			}
			if local == nil || localFields[field] != upFields[field] {
				candidate.Fields = append(candidate.Fields, metadataSyncField{Field: field, Local: localFields[field], Upstream: upFields[field]})
			}
		}
		if local != nil && len(candidate.Fields) == 0 {
			candidate.Kind = "unchanged"
		}
		candidates = append(candidates, candidate)
	}
	common.ApiSuccess(c, gin.H{"source": catalog.Source, "candidates": candidates})
}

func SyncUpstreamModels(c *gin.Context) {
	var request struct {
		Source        string                        `json:"source"`
		Locale        string                        `json:"locale"`
		SourceVersion string                        `json:"source_version"`
		Selections    []model.MetadataSyncSelection `json:"selections"`
	}
	if err := common.DecodeJson(c.Request.Body, &request); err != nil || len(request.Selections) == 0 || request.SourceVersion == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Preview and select metadata changes before applying"})
		return
	}
	catalog, err := fetchMetadataCatalogBySource(c.Request.Context(), request.Source, request.Locale, syncSourceOfficial)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if catalog.Source.Version != request.SourceVersion {
		c.JSON(http.StatusConflict, gin.H{"success": false, "message": "Upstream metadata changed; preview again"})
		return
	}
	updates := make([]model.MetadataSyncUpdate, 0, len(request.Selections))
	for _, selection := range request.Selections {
		entry, _, exists := catalog.Resolve(selection.ModelName, true)
		if !exists {
			c.JSON(http.StatusConflict, gin.H{"success": false, "message": "Selected upstream model is no longer available"})
			return
		}
		updates = append(updates, model.MetadataSyncUpdate{MetadataSyncSelection: selection, Values: entry.Values})
	}
	result, err := model.ApplyMetadataSync(updates, catalog.Vendors)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, model.ErrMetadataSyncConflict) {
			status = http.StatusConflict
		}
		c.JSON(status, gin.H{"success": false, "message": err.Error()})
		return
	}
	recordManageAudit(c, "model.metadata.sync", map[string]any{
		"source":          catalog.Source.Source,
		"created_models":  result.CreatedModels,
		"updated_models":  result.UpdatedModels,
		"created_vendors": result.CreatedVendors,
	})
	common.ApiSuccess(c, result)
}

type enrichMissingRequest struct {
	Source        string   `json:"source"`
	Locale        string   `json:"locale"`
	DryRun        bool     `json:"dry_run"`
	OnlyFillEmpty *bool    `json:"only_fill_empty"`
	ModelNames    []string `json:"model_names"`
}

type enrichPreviewItem struct {
	ModelName      string               `json:"model_name"`
	Action         string               `json:"action"` // "create" | "update" | "skip" | "unmatched"
	MatchedSource  string               `json:"matched_source,omitempty"`
	MatchedFrom    string               `json:"matched_from,omitempty"`
	FilledFields   []string             `json:"filled_fields"`
	VendorToCreate string               `json:"vendor_to_create,omitempty"`
	Values         model.MetadataValues `json:"values"`
}

type enrichMissingResponse struct {
	DryRun          bool                   `json:"dry_run"`
	Source          string                 `json:"source"`
	Locale          string                 `json:"locale"`
	SourceStatuses  []metadataSourceStatus `json:"source_statuses,omitempty"`
	CreatedModels   []string               `json:"created_models"`
	UpdatedModels   []string               `json:"updated_models"`
	CreatedVendors  []string               `json:"created_vendors"`
	UnmatchedModels []string               `json:"unmatched_models"`
	Items           []enrichPreviewItem    `json:"items"`
}

const (
	maxEnrichMissingBodyBytes = int64(1 << 20)
	maxEnrichModelNames       = 500
)

// EnrichMissingModelsMeta smartly enriches missing channel models and sparse
// existing model metadata using multi-source aggregation + fuzzy matching +
// local inference, preserving hand-edited fields when only_fill_empty is true.
func EnrichMissingModelsMeta(c *gin.Context) {
	var req enrichMissingRequest
	if c.Request.Body != nil {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxEnrichMissingBodyBytes)
		if err := common.DecodeJson(c.Request.Body, &req); err != nil && !errors.Is(err, io.EOF) {
			var maxBytesErr *http.MaxBytesError
			if errors.As(err, &maxBytesErr) {
				common.ApiErrorStatus(c, http.StatusRequestEntityTooLarge, common.NewMessage("Request body too large"))
				return
			}
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid request payload"})
			return
		}
	}
	if len(req.ModelNames) > maxEnrichModelNames {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(
			"Too many models requested (max {{max}})",
			map[string]any{"max": maxEnrichModelNames},
		))
		return
	}
	onlyFillEmpty := true
	if req.OnlyFillEmpty != nil {
		onlyFillEmpty = *req.OnlyFillEmpty
	}

	catalog, err := fetchMetadataCatalogBySource(c.Request.Context(), req.Source, req.Locale, syncSourceAuto)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	locals, vendors, err := model.GetMetadataSyncState(model.DB)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	vendorByID := make(map[int]*model.Vendor, len(vendors))
	for _, v := range vendors {
		vendorByID[v.Id] = v
	}

	targetSet := make(map[string]struct{})
	explicitTargets := len(req.ModelNames) > 0
	if explicitTargets {
		for _, raw := range req.ModelNames {
			name := strings.TrimSpace(raw)
			if name != "" {
				targetSet[name] = struct{}{}
			}
		}
	} else {
		missing, err := model.GetMissingModels()
		if err != nil {
			common.ApiError(c, err)
			return
		}
		for _, name := range missing {
			targetSet[name] = struct{}{}
		}
		if configured, cfgErr := model.GetConfiguredModelChannels(); cfgErr == nil {
			for name := range configured {
				targetSet[name] = struct{}{}
			}
		}
		for name := range locals {
			targetSet[name] = struct{}{}
		}
	}

	targets := make([]string, 0, len(targetSet))
	for name := range targetSet {
		targets = append(targets, name)
	}
	sort.Strings(targets)

	resp := enrichMissingResponse{
		DryRun:          req.DryRun,
		Source:          catalog.Source.Source,
		Locale:          catalog.Source.Locale,
		SourceStatuses:  catalog.Source.SourceStatuses,
		CreatedModels:   []string{},
		UpdatedModels:   []string{},
		CreatedVendors:  []string{},
		UnmatchedModels: []string{},
		Items:           make([]enrichPreviewItem, 0, len(targets)),
	}

	updates := make([]model.MetadataSyncUpdate, 0, len(targets))
	vendorsToCreateSet := make(map[string]struct{})

	for _, name := range targets {
		local := locals[name]
		// Respect sync_official=0 during bulk enrichment (still allow explicit dry-run single-model form fill).
		if local != nil && local.SyncOfficial == 0 && !(explicitTargets && req.DryRun) {
			continue
		}

		entry, matchedFrom, found := catalog.Resolve(name, true)
		if !found {
			resp.UnmatchedModels = append(resp.UnmatchedModels, name)
			resp.Items = append(resp.Items, enrichPreviewItem{
				ModelName:    name,
				Action:       "unmatched",
				FilledFields: []string{},
			})
			continue
		}

		up := entry.Values
		if up.Status == 0 {
			up.Status = 1
		}
		if err := model.ValidateMetadataValues(up); err != nil {
			up.Endpoints = inferDefaultEndpoints(name, up.Vendor)
		}

		var localVendor *model.Vendor
		if local != nil {
			localVendor = vendorByID[local.VendorID]
		}
		upSpecs := model.NormalizeModelSpecs(derefSpecs(up.Specs))

		vendorToCreate := ""
		if up.Vendor != "" && model.FindMetadataVendor(vendors, up.Vendor) == nil {
			if _, exists := catalog.Vendors[up.Vendor]; exists {
				vendorToCreate = up.Vendor
			}
		}

		if local == nil {
			filled := make([]string, 0, 6)
			if strings.TrimSpace(up.Description) != "" {
				filled = append(filled, "description")
			}
			if strings.TrimSpace(up.Icon) != "" {
				filled = append(filled, "icon")
			}
			if strings.TrimSpace(up.Tags) != "" {
				filled = append(filled, "tags")
			}
			if strings.TrimSpace(up.Vendor) != "" {
				filled = append(filled, "vendor")
			}
			if strings.TrimSpace(up.Endpoints) != "" {
				filled = append(filled, "endpoints")
			}
			if !upSpecs.IsEmpty() {
				filled = append(filled, "specs")
			}
			if vendorToCreate != "" {
				vendorsToCreateSet[vendorToCreate] = struct{}{}
			}
			item := enrichPreviewItem{
				ModelName:      name,
				Action:         "create",
				MatchedSource:  entry.Source,
				FilledFields:   filled,
				VendorToCreate: vendorToCreate,
				Values:         up,
			}
			if matchedFrom != "" && matchedFrom != name {
				item.MatchedFrom = matchedFrom
			}
			resp.Items = append(resp.Items, item)
			resp.CreatedModels = append(resp.CreatedModels, name)
			updates = append(updates, model.MetadataSyncUpdate{
				MetadataSyncSelection: model.MetadataSyncSelection{
					ModelName:     name,
					RecordVersion: model.MetadataRecordVersion(nil, nil, model.FindMetadataVendor(vendors, up.Vendor)),
					Create:        true,
					Fields:        model.MetadataSyncFields,
				},
				Values: up,
			})
			continue
		}

		// Existing model: compute fields to fill (respecting onlyFillEmpty)
		localSpecs, _ := model.GetModelSpecs(name)
		filled := make([]string, 0, 6)
		applyValues := up

		shouldFillStr := func(cur, next string) bool {
			next = strings.TrimSpace(next)
			if next == "" {
				return false
			}
			if onlyFillEmpty {
				return strings.TrimSpace(cur) == ""
			}
			return strings.TrimSpace(cur) != next
		}

		if shouldFillStr(local.Description, up.Description) {
			filled = append(filled, "description")
		}
		if shouldFillStr(local.Icon, up.Icon) {
			filled = append(filled, "icon")
		}
		if shouldFillStr(local.Tags, up.Tags) {
			filled = append(filled, "tags")
		}
		localVendorName := ""
		if localVendor != nil {
			localVendorName = localVendor.Name
		}
		if shouldFillStr(localVendorName, up.Vendor) {
			filled = append(filled, "vendor")
			if vendorToCreate != "" {
				vendorsToCreateSet[vendorToCreate] = struct{}{}
			}
		} else {
			vendorToCreate = ""
		}
		if shouldFillStr(local.Endpoints, up.Endpoints) {
			filled = append(filled, "endpoints")
		}
		if !upSpecs.IsEmpty() {
			mergedSpecs := model.MergeModelSpecs(localSpecs, upSpecs, onlyFillEmpty)
			if !model.ModelSpecsEqual(localSpecs, mergedSpecs) {
				filled = append(filled, "specs")
				ms := mergedSpecs
				applyValues.Specs = &ms
			}
		}

		if len(filled) == 0 {
			if explicitTargets {
				item := enrichPreviewItem{
					ModelName:     name,
					Action:        "skip",
					MatchedSource: entry.Source,
					FilledFields:  []string{},
					Values:        up,
				}
				if matchedFrom != "" && matchedFrom != name {
					item.MatchedFrom = matchedFrom
				}
				resp.Items = append(resp.Items, item)
			}
			continue
		}

		item := enrichPreviewItem{
			ModelName:      name,
			Action:         "update",
			MatchedSource:  entry.Source,
			FilledFields:   filled,
			VendorToCreate: vendorToCreate,
			Values:         applyValues,
		}
		if matchedFrom != "" && matchedFrom != name {
			item.MatchedFrom = matchedFrom
		}
		resp.Items = append(resp.Items, item)
		resp.UpdatedModels = append(resp.UpdatedModels, name)
		updates = append(updates, model.MetadataSyncUpdate{
			MetadataSyncSelection: model.MetadataSyncSelection{
				ModelName:     name,
				RecordVersion: model.MetadataRecordVersion(local, localVendor, model.FindMetadataVendor(vendors, applyValues.Vendor)),
				Create:        false,
				Fields:        filled,
			},
			Values: applyValues,
		})
	}

	for vName := range vendorsToCreateSet {
		resp.CreatedVendors = append(resp.CreatedVendors, vName)
	}
	sort.Strings(resp.CreatedVendors)

	if req.DryRun || len(updates) == 0 {
		common.ApiSuccess(c, resp)
		return
	}

	result, err := model.ApplyMetadataSync(updates, catalog.Vendors)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, model.ErrMetadataSyncConflict) {
			status = http.StatusConflict
		}
		c.JSON(status, gin.H{"success": false, "message": err.Error()})
		return
	}

	resp.CreatedModels = result.CreatedModels
	resp.UpdatedModels = make([]string, 0, len(result.UpdatedModels))
	for _, u := range result.UpdatedModels {
		resp.UpdatedModels = append(resp.UpdatedModels, u.ModelName)
	}
	resp.CreatedVendors = result.CreatedVendors
	recordManageAudit(c, "model.metadata.enrich", map[string]any{
		"source":          catalog.Source.Source,
		"created_models":  resp.CreatedModels,
		"updated_models":  resp.UpdatedModels,
		"created_vendors": resp.CreatedVendors,
	})
	common.ApiSuccess(c, resp)
}
