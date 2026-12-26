package channelhealth

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
)

const (
	minuteBucketSeconds      = int64(60)
	hourBucketSeconds        = int64(3600)
	minuteRetentionSeconds   = int64(24 * 3600)
	hourRetentionSeconds     = int64(7 * 24 * 3600)
	maxErrorCodesPerBucket   = 32
	maxSampleMessageRunes    = 180
	cleanupIntervalRecords   = 512
	maxHistoricalLogScan     = 10000
	maxSummaryLogScan        = 2000
	historicalLogPageSize    = 1000
	backfillCacheTTL         = 60 * time.Second
	maxBackfillCacheEntries  = 64
	otherErrorCodeBucketName = "other"
)

var statusCodeRegex = regexp.MustCompile(`status_code\s*=\s*(\d{3})`)

type errorCounter struct {
	statusCode     int
	errorCode      string
	errorType      string
	count          int64
	lastOccurredAt int64
	sampleMessage  string
}

type bucketData struct {
	requestCount     int64
	successCount     int64
	errorCount       int64
	totalLatencyMs   int64
	latencyCount     int64
	lastRequestAt    int64
	lastErrorAt      int64
	lastErrorCode    string
	lastStatusCode   int
	lastErrorMessage string
	errors           map[string]*errorCounter
}

func (b *bucketData) add(sample AttemptSample) {
	b.requestCount++
	if sample.Timestamp > b.lastRequestAt {
		b.lastRequestAt = sample.Timestamp
	}
	if sample.LatencyMs > 0 {
		b.totalLatencyMs += sample.LatencyMs
		b.latencyCount++
	}
	if sample.Success {
		b.successCount++
		return
	}

	b.errorCount++
	code := normalizeErrorCode(sample.StatusCode, sample.ErrorCode, sample.ErrorType)
	msg := truncateMessage(sample.ErrorMessage)
	if sample.Timestamp >= b.lastErrorAt {
		b.lastErrorAt = sample.Timestamp
		b.lastErrorCode = code
		b.lastStatusCode = sample.StatusCode
		if msg != "" {
			b.lastErrorMessage = msg
		}
	}

	if b.errors == nil {
		b.errors = make(map[string]*errorCounter, 4)
	}
	key := makeErrorKey(sample.StatusCode, code)
	entry, ok := b.errors[key]
	if !ok {
		if len(b.errors) >= maxErrorCodesPerBucket {
			key = makeErrorKey(0, otherErrorCodeBucketName)
			entry, ok = b.errors[key]
			if !ok {
				entry = &errorCounter{errorCode: otherErrorCodeBucketName}
				b.errors[key] = entry
			}
		} else {
			entry = &errorCounter{
				statusCode: sample.StatusCode,
				errorCode:  code,
				errorType:  sample.ErrorType,
			}
			b.errors[key] = entry
		}
	}
	entry.count++
	if sample.Timestamp >= entry.lastOccurredAt {
		entry.lastOccurredAt = sample.Timestamp
		if msg != "" {
			entry.sampleMessage = msg
		}
		if entry.errorType == "" && sample.ErrorType != "" {
			entry.errorType = sample.ErrorType
		}
	}
}

func (b *bucketData) mergeFrom(src *bucketData) {
	if src == nil || src.requestCount == 0 {
		return
	}
	b.requestCount += src.requestCount
	b.successCount += src.successCount
	b.errorCount += src.errorCount
	b.totalLatencyMs += src.totalLatencyMs
	b.latencyCount += src.latencyCount
	if src.lastRequestAt > b.lastRequestAt {
		b.lastRequestAt = src.lastRequestAt
	}
	if src.lastErrorAt >= b.lastErrorAt && src.lastErrorAt > 0 {
		b.lastErrorAt = src.lastErrorAt
		b.lastErrorCode = src.lastErrorCode
		b.lastStatusCode = src.lastStatusCode
		if src.lastErrorMessage != "" {
			b.lastErrorMessage = src.lastErrorMessage
		}
	}
	if len(src.errors) == 0 {
		return
	}
	if b.errors == nil {
		b.errors = make(map[string]*errorCounter, len(src.errors))
	}
	for key, srcErr := range src.errors {
		dst, ok := b.errors[key]
		if !ok {
			copied := *srcErr
			b.errors[key] = &copied
			continue
		}
		dst.count += srcErr.count
		if srcErr.lastOccurredAt >= dst.lastOccurredAt {
			dst.lastOccurredAt = srcErr.lastOccurredAt
			if srcErr.sampleMessage != "" {
				dst.sampleMessage = srcErr.sampleMessage
			}
			if dst.errorType == "" && srcErr.errorType != "" {
				dst.errorType = srcErr.errorType
			}
		}
	}
}

type modelSeries struct {
	minuteBuckets map[int64]*bucketData
	hourBuckets   map[int64]*bucketData
}

type backfillCacheKey struct {
	channelId int
	window    string
	startTs   int64
	endTs     int64
}

type backfillCacheEntry struct {
	expiresAt time.Time
	samples   []AttemptSample
}

type Store struct {
	mu               sync.RWMutex
	channels         map[int]map[string]*modelSeries
	processStartedAt int64
	recordOps        int64
	nowFunc          func() time.Time

	backfillMu    sync.Mutex
	backfillCache map[backfillCacheKey]backfillCacheEntry
}

func NewStore(nowFunc func() time.Time) *Store {
	if nowFunc == nil {
		nowFunc = time.Now
	}
	return &Store{
		channels:         make(map[int]map[string]*modelSeries),
		processStartedAt: nowFunc().Unix(),
		nowFunc:          nowFunc,
		backfillCache:    make(map[backfillCacheKey]backfillCacheEntry),
	}
}

var defaultStore = NewStore(time.Now)

func DefaultStore() *Store {
	return defaultStore
}

func Record(sample AttemptSample) {
	defaultStore.Record(sample)
}

func RecordRelayAttempt(ctx context.Context, channelId int, info *relaycommon.RelayInfo, attemptStart time.Time, apiErr *types.NewAPIError, upstreamAddresses ...string) bool {
	return defaultStore.RecordRelayAttempt(ctx, channelId, info, attemptStart, apiErr, upstreamAddresses...)
}

func (s *Store) RecordRelayAttempt(ctx context.Context, channelId int, info *relaycommon.RelayInfo, attemptStart time.Time, apiErr *types.NewAPIError, upstreamAddresses ...string) bool {
	if channelId <= 0 || info == nil {
		return false
	}
	outcome := perfmetrics.ClassifyRelayOutcome(ctx, info, apiErr)
	if outcome == perfmetrics.OutcomeIgnored {
		return false
	}
	modelName := strings.TrimSpace(info.OriginModelName)
	if modelName == "" && info.HasChannelMeta() {
		modelName = strings.TrimSpace(info.UpstreamModelName)
	}
	if modelName == "" {
		return false
	}

	now := s.nowFunc()
	latencyMs := int64(0)
	if !attemptStart.IsZero() && info.RelayFormat != types.RelayFormatOpenAIRealtime {
		latencyMs = max(now.Sub(attemptStart).Milliseconds(), 0)
	}

	sample := AttemptSample{
		ChannelId: channelId,
		Model:     modelName,
		Success:   outcome == perfmetrics.OutcomeSuccess,
		LatencyMs: latencyMs,
		Timestamp: now.Unix(),
	}
	if !sample.Success {
		sample.StatusCode, sample.ErrorCode, sample.ErrorType, sample.ErrorMessage = extractFailureDetails(info, apiErr, upstreamAddresses...)
	}
	s.Record(sample)
	return !sample.Success
}

func (s *Store) Record(sample AttemptSample) {
	if sample.ChannelId <= 0 {
		return
	}
	modelName := strings.TrimSpace(sample.Model)
	if modelName == "" {
		return
	}
	sample.Model = modelName
	if sample.Timestamp <= 0 {
		sample.Timestamp = s.nowFunc().Unix()
	}
	if sample.LatencyMs < 0 {
		sample.LatencyMs = 0
	}

	minTs := alignBucket(sample.Timestamp, minuteBucketSeconds)
	hourTs := alignBucket(sample.Timestamp, hourBucketSeconds)

	s.mu.Lock()
	defer s.mu.Unlock()

	models := s.channels[sample.ChannelId]
	if models == nil {
		models = make(map[string]*modelSeries)
		s.channels[sample.ChannelId] = models
	}
	series := models[modelName]
	if series == nil {
		series = &modelSeries{
			minuteBuckets: make(map[int64]*bucketData),
			hourBuckets:   make(map[int64]*bucketData),
		}
		models[modelName] = series
	}

	minBucket := series.minuteBuckets[minTs]
	if minBucket == nil {
		minBucket = &bucketData{}
		series.minuteBuckets[minTs] = minBucket
	}
	minBucket.add(sample)

	hourBucket := series.hourBuckets[hourTs]
	if hourBucket == nil {
		hourBucket = &bucketData{}
		series.hourBuckets[hourTs] = hourBucket
	}
	hourBucket.add(sample)

	s.recordOps++
	if s.recordOps%cleanupIntervalRecords == 0 {
		s.pruneLocked(sample.Timestamp)
	}
}

func (s *Store) pruneLocked(nowTs int64) {
	minCutoff := alignBucket(nowTs-minuteRetentionSeconds, minuteBucketSeconds)
	hourCutoff := alignBucket(nowTs-hourRetentionSeconds, hourBucketSeconds)
	for channelId, models := range s.channels {
		for modelName, series := range models {
			for ts := range series.minuteBuckets {
				if ts < minCutoff {
					delete(series.minuteBuckets, ts)
				}
			}
			for ts := range series.hourBuckets {
				if ts < hourCutoff {
					delete(series.hourBuckets, ts)
				}
			}
			if len(series.minuteBuckets) == 0 && len(series.hourBuckets) == 0 {
				delete(models, modelName)
			}
		}
		if len(models) == 0 {
			delete(s.channels, channelId)
		}
	}
}

func (s *Store) QueryChannelHealth(ctx context.Context, channel *model.Channel, windowRaw string, role int) ChannelHealthReport {
	return s.QueryChannelHealthInLocation(ctx, channel, windowRaw, role, nil)
}

func (s *Store) QueryChannelHealthInLocation(ctx context.Context, channel *model.Channel, windowRaw string, role int, loc *time.Location) ChannelHealthReport {
	spec := ResolveWindow(windowRaw)
	now := s.nowFunc()
	if loc != nil {
		now = now.In(loc)
	}
	startTs, endTs, windowSeconds := WindowBounds(spec, now)
	alignedStart := alignBucket(startTs, spec.BucketSeconds)

	configuredModels := parseConfiguredModels(channel)
	configuredSet := make(map[string]struct{}, len(configuredModels))
	for _, m := range configuredModels {
		configuredSet[m] = struct{}{}
	}
	disabledModels := channel.GetDisabledModels()

	perModelBuckets := s.snapshotChannelBuckets(channel.Id, spec, alignedStart, endTs)

	hasBackfill := false
	if startTs < s.processStartedAt && model.LOG_DB != nil {
		backfillEnd := min(endTs, s.processStartedAt-1)
		if backfillEnd >= startTs {
			samples := s.loadHistoricalSamples(ctx, channel.Id, spec.Name, startTs, backfillEnd, role, maxHistoricalLogScan)
			if len(samples) > 0 {
				hasBackfill = true
				mergeSamplesIntoBuckets(perModelBuckets, samples, spec.BucketSeconds)
			}
		}
	}

	allModelNames := make([]string, 0, len(configuredModels)+len(perModelBuckets))
	allModelNames = append(allModelNames, configuredModels...)
	for modelName := range perModelBuckets {
		if _, ok := configuredSet[modelName]; !ok {
			allModelNames = append(allModelNames, modelName)
		}
	}

	report := ChannelHealthReport{
		ChannelId:             channel.Id,
		ChannelName:           channel.Name,
		ChannelStatus:         channel.Status,
		AutoBan:               channel.GetAutoBan(),
		StatusReason:          channel.GetStatusReason(),
		AutoEnableAt:          channel.GetHealthAutoEnableAt(),
		DisabledModelsCount:   len(disabledModels),
		Window:                spec.Name,
		WindowSeconds:         windowSeconds,
		WindowStart:           startTs,
		WindowEnd:             endTs,
		GeneratedAt:           endTs,
		TotalModels:           len(allModelNames),
		ErrorLogEnabled:       constant.ErrorLogEnabled,
		HasHistoricalBackfill: hasBackfill,
		ErrorCodes:            []ErrorCodeStat{},
		Timeline:              buildEmptyTimeline(startTs, endTs, spec.TimelineBuckets),
		Models:                make([]ModelHealth, 0, len(allModelNames)),
	}

	windowHours := float64(windowSeconds) / 3600.0
	windowMinutes := float64(windowSeconds) / 60.0

	overall := &bucketData{}
	errorCodeModels := make(map[string]map[string]struct{})
	overallTimeline := make([]timelineAccumulator, spec.TimelineBuckets)

	for _, modelName := range allModelNames {
		_, configured := configuredSet[modelName]
		buckets := perModelBuckets[modelName]

		modelAgg := &bucketData{}
		modelTimeline := make([]timelineAccumulator, spec.TimelineBuckets)

		for bucketTs, b := range buckets {
			modelAgg.mergeFrom(b)
			overall.mergeFrom(b)

			idx := timelineSlotIndex(bucketTs, startTs, endTs, spec.TimelineBuckets)
			if idx >= 0 && idx < spec.TimelineBuckets {
				modelTimeline[idx].requests += b.requestCount
				modelTimeline[idx].success += b.successCount
				modelTimeline[idx].errors += b.errorCount

				overallTimeline[idx].requests += b.requestCount
				overallTimeline[idx].success += b.successCount
				overallTimeline[idx].errors += b.errorCount
			}
		}

		for errKey := range modelAgg.errors {
			set := errorCodeModels[errKey]
			if set == nil {
				set = make(map[string]struct{})
				errorCodeModels[errKey] = set
			}
			set[modelName] = struct{}{}
		}

		status := ClassifyHealthStatus(modelAgg.requestCount, modelAgg.successCount)
		switch status {
		case StatusHealthy:
			report.HealthyModels++
		case StatusDegraded:
			report.DegradedModels++
		case StatusUnhealthy:
			report.UnhealthyModels++
		default:
			report.IdleModels++
		}
		if modelAgg.requestCount > 0 {
			report.ActiveModels++
		}

		disabledInfo, isDisabled := disabledModels[modelName]
		mh := ModelHealth{
			ModelName:        modelName,
			Configured:       configured,
			Disabled:         isDisabled,
			DisabledReason:   disabledInfo.Reason,
			DisabledAt:       disabledInfo.DisabledAt,
			AutoEnableAt:     disabledInfo.AutoEnableAt,
			Status:           status,
			TotalRequests:    modelAgg.requestCount,
			SuccessCount:     modelAgg.successCount,
			ErrorCount:       modelAgg.errorCount,
			ErrorsPerHour:    roundRate(float64(modelAgg.errorCount) / windowHours),
			ErrorsPerMinute:  roundRate(float64(modelAgg.errorCount) / windowMinutes),
			LastRequestAt:    modelAgg.lastRequestAt,
			LastErrorAt:      modelAgg.lastErrorAt,
			LastErrorCode:    modelAgg.lastErrorCode,
			LastStatusCode:   modelAgg.lastStatusCode,
			LastErrorMessage: modelAgg.lastErrorMessage,
			ErrorCodes:       buildErrorCodeStats(modelAgg.errors, modelAgg.errorCount, windowHours, windowMinutes, nil),
			Timeline:         finalizeTimeline(startTs, endTs, modelTimeline),
		}
		if modelAgg.requestCount > 0 {
			mh.SuccessRate = roundRatio(float64(modelAgg.successCount) / float64(modelAgg.requestCount))
			mh.ErrorRate = roundRatio(float64(modelAgg.errorCount) / float64(modelAgg.requestCount))
		}
		if modelAgg.latencyCount > 0 {
			mh.AvgLatencyMs = modelAgg.totalLatencyMs / modelAgg.latencyCount
		}
		report.Models = append(report.Models, mh)
	}

	sortModelsForHealthReport(report.Models)

	report.Status = ClassifyHealthStatus(overall.requestCount, overall.successCount)
	report.TotalRequests = overall.requestCount
	report.SuccessCount = overall.successCount
	report.ErrorCount = overall.errorCount
	report.ErrorsPerHour = roundRate(float64(overall.errorCount) / windowHours)
	report.ErrorsPerMinute = roundRate(float64(overall.errorCount) / windowMinutes)
	report.LastRequestAt = overall.lastRequestAt
	report.LastErrorAt = overall.lastErrorAt
	if overall.requestCount > 0 {
		report.SuccessRate = roundRatio(float64(overall.successCount) / float64(overall.requestCount))
		report.ErrorRate = roundRatio(float64(overall.errorCount) / float64(overall.requestCount))
	}
	if overall.latencyCount > 0 {
		report.AvgLatencyMs = overall.totalLatencyMs / overall.latencyCount
	}
	report.ErrorCodes = buildErrorCodeStats(overall.errors, overall.errorCount, windowHours, windowMinutes, errorCodeModels)
	report.Timeline = finalizeTimeline(startTs, endTs, overallTimeline)

	return report
}

func (s *Store) QueryChannelsSummary(ctx context.Context, channelIds []int, windowRaw string, role int) map[int]ChannelHealthSummary {
	return s.QueryChannelsSummaryInLocation(ctx, channelIds, windowRaw, role, nil)
}

func (s *Store) QueryChannelsSummaryInLocation(ctx context.Context, channelIds []int, windowRaw string, role int, loc *time.Location) map[int]ChannelHealthSummary {
	spec := ResolveWindow(windowRaw)
	now := s.nowFunc()
	if loc != nil {
		now = now.In(loc)
	}
	startTs, endTs, windowSeconds := WindowBounds(spec, now)
	alignedStart := alignBucket(startTs, spec.BucketSeconds)
	windowHours := float64(windowSeconds) / 3600.0
	windowMinutes := float64(windowSeconds) / 60.0

	result := make(map[int]ChannelHealthSummary, len(channelIds))
	for _, channelId := range channelIds {
		if channelId <= 0 {
			continue
		}
		perModelBuckets := s.snapshotChannelBuckets(channelId, spec, alignedStart, endTs)
		if startTs < s.processStartedAt && model.LOG_DB != nil {
			backfillEnd := min(endTs, s.processStartedAt-1)
			if backfillEnd >= startTs {
				samples := s.loadHistoricalSamples(ctx, channelId, spec.Name, startTs, backfillEnd, role, maxSummaryLogScan)
				if len(samples) > 0 {
					mergeSamplesIntoBuckets(perModelBuckets, samples, spec.BucketSeconds)
				}
			}
		}

		overall := &bucketData{}
		activeModels := 0
		unhealthyModels := 0
		degradedModels := 0

		for _, buckets := range perModelBuckets {
			modelAgg := &bucketData{}
			for _, b := range buckets {
				modelAgg.mergeFrom(b)
				overall.mergeFrom(b)
			}
			if modelAgg.requestCount > 0 {
				activeModels++
				switch ClassifyHealthStatus(modelAgg.requestCount, modelAgg.successCount) {
				case StatusUnhealthy:
					unhealthyModels++
				case StatusDegraded:
					degradedModels++
				}
			}
		}

		summary := ChannelHealthSummary{
			ChannelId:       channelId,
			Status:          ClassifyHealthStatus(overall.requestCount, overall.successCount),
			TotalRequests:   overall.requestCount,
			SuccessCount:    overall.successCount,
			ErrorCount:      overall.errorCount,
			ErrorsPerHour:   roundRate(float64(overall.errorCount) / windowHours),
			ErrorsPerMinute: roundRate(float64(overall.errorCount) / windowMinutes),
			ActiveModels:    activeModels,
			UnhealthyModels: unhealthyModels,
			DegradedModels:  degradedModels,
			LastErrorAt:     overall.lastErrorAt,
		}
		if overall.requestCount > 0 {
			summary.SuccessRate = roundRatio(float64(overall.successCount) / float64(overall.requestCount))
			summary.ErrorRate = roundRatio(float64(overall.errorCount) / float64(overall.requestCount))
		}
		if len(overall.errors) > 0 {
			top := buildErrorCodeStats(overall.errors, overall.errorCount, windowHours, windowMinutes, nil)
			if len(top) > 0 {
				summary.TopErrorCode = top[0].ErrorCode
				summary.TopStatusCode = top[0].StatusCode
				summary.TopErrorCount = top[0].Count
			}
		}
		result[channelId] = summary
	}
	return result
}

// QueryEvaluationSnapshot computes effective channel-level and per-model counts
// for auto-ban rule evaluation, strictly excluding buckets/samples recorded
// before each target's most recent manual/cooldown restore timestamp so restored
// targets start from a clean evaluation slate.
func (s *Store) QueryEvaluationSnapshot(ctx context.Context, channel *model.Channel, windowRaw string, includeHistorical bool, role int) EvaluationSnapshot {
	spec := ResolveWindow(windowRaw)
	now := s.nowFunc()
	startTs, endTs, _ := WindowBounds(spec, now)
	alignedStart := alignBucket(startTs, spec.BucketSeconds)

	configuredModels := parseConfiguredModels(channel)
	channelResetAt := channel.GetHealthBanResetAt()
	modelResetMap := channel.GetModelBanResetMap()

	perModelBuckets := s.snapshotChannelBuckets(channel.Id, spec, alignedStart, endTs)
	if includeHistorical && startTs < s.processStartedAt && model.LOG_DB != nil {
		backfillEnd := min(endTs, s.processStartedAt-1)
		if backfillEnd >= startTs {
			samples := s.loadHistoricalSamples(ctx, channel.Id, spec.Name, startTs, backfillEnd, role, maxHistoricalLogScan)
			if len(samples) > 0 {
				mergeSamplesIntoBuckets(perModelBuckets, samples, spec.BucketSeconds)
			}
		}
	}

	channelMinBucketTs := effectiveMinBucketTs(startTs, channelResetAt, spec.BucketSeconds)
	var channelTotal, channelSuccess, channelErrors int64
	modelMetrics := make(map[string]EvaluationMetrics, len(perModelBuckets))

	for modelName, buckets := range perModelBuckets {
		modelMinBucketTs := effectiveMinBucketTs(startTs, modelResetMap[modelName], spec.BucketSeconds)
		var mTotal, mSuccess, mErrors int64
		for bucketTs, b := range buckets {
			if bucketTs >= channelMinBucketTs {
				channelTotal += b.requestCount
				channelSuccess += b.successCount
				channelErrors += b.errorCount
			}
			if bucketTs >= modelMinBucketTs {
				mTotal += b.requestCount
				mSuccess += b.successCount
				mErrors += b.errorCount
			}
		}
		if mTotal > 0 {
			modelMetrics[modelName] = EvaluationMetrics{
				TotalRequests: mTotal,
				SuccessCount:  mSuccess,
				ErrorCount:    mErrors,
				SuccessRate:   roundRatio(float64(mSuccess) / float64(mTotal)),
			}
		}
	}

	channelMetrics := EvaluationMetrics{
		TotalRequests: channelTotal,
		SuccessCount:  channelSuccess,
		ErrorCount:    channelErrors,
	}
	if channelTotal > 0 {
		channelMetrics.SuccessRate = roundRatio(float64(channelSuccess) / float64(channelTotal))
	}

	return EvaluationSnapshot{
		Window:          spec.Name,
		EvaluatedAt:     endTs,
		Channel:         channelMetrics,
		Models:          modelMetrics,
		ConfiguredCount: len(configuredModels),
	}
}

func effectiveMinBucketTs(windowStartTs, resetAt, bucketSeconds int64) int64 {
	if resetAt <= windowStartTs {
		return alignBucket(windowStartTs, bucketSeconds)
	}
	alignedReset := alignBucket(resetAt, bucketSeconds)
	if resetAt%bucketSeconds != 0 {
		// Skip the straddling partial bucket so pre-restore failures never leak in.
		return alignedReset + bucketSeconds
	}
	return alignedReset
}

func (s *Store) snapshotChannelBuckets(channelId int, spec WindowSpec, alignedStart, endTs int64) map[string]map[int64]*bucketData {
	s.mu.RLock()
	defer s.mu.RUnlock()

	out := make(map[string]map[int64]*bucketData)
	models := s.channels[channelId]
	if len(models) == 0 {
		return out
	}

	for modelName, series := range models {
		srcBuckets := series.minuteBuckets
		if spec.UseHourBuckets {
			srcBuckets = series.hourBuckets
		}
		for ts, b := range srcBuckets {
			if ts < alignedStart || ts > endTs || b.requestCount == 0 {
				continue
			}
			dstMap := out[modelName]
			if dstMap == nil {
				dstMap = make(map[int64]*bucketData)
				out[modelName] = dstMap
			}
			copied := &bucketData{}
			copied.mergeFrom(b)
			dstMap[ts] = copied
		}
	}
	return out
}

func (s *Store) loadHistoricalSamples(ctx context.Context, channelId int, windowName string, startTs, endTs int64, role int, limit int) []AttemptSample {
	if model.LOG_DB == nil || channelId <= 0 || endTs < startTs {
		return nil
	}
	// Align cache key to 60s boundaries so repeated polls share the backfill snapshot.
	key := backfillCacheKey{
		channelId: channelId,
		window:    windowName,
		startTs:   alignBucket(startTs, 60),
		endTs:     endTs,
	}
	now := s.nowFunc()
	s.backfillMu.Lock()
	if cached, ok := s.backfillCache[key]; ok && now.Before(cached.expiresAt) {
		s.backfillMu.Unlock()
		return cached.samples
	}
	s.backfillMu.Unlock()

	samples := make([]AttemptSample, 0, 64)
	filter := model.LogFilter{
		Channel:        channelId,
		StartTimestamp: startTs,
		EndTimestamp:   endTs,
	}
	for offset := 0; offset < limit; offset += historicalLogPageSize {
		if ctx != nil && ctx.Err() != nil {
			return nil
		}
		pageSize := min(historicalLogPageSize, limit-offset)
		logs, _, err := model.GetAllLogs(filter, offset, pageSize)
		if err != nil {
			return nil
		}
		if role >= common.RoleRootUser {
			model.FormatRootLogs(logs)
		} else {
			model.FormatAdminLogs(logs)
		}
		for _, log := range logs {
			if log == nil || (log.Type != model.LogTypeConsume && log.Type != model.LogTypeError) {
				continue
			}
			if sample, ok := sampleFromLog(log); ok {
				samples = append(samples, sample)
			}
		}
		if len(logs) < pageSize {
			break
		}
	}

	s.backfillMu.Lock()
	if len(s.backfillCache) >= maxBackfillCacheEntries {
		for k, v := range s.backfillCache {
			if !now.Before(v.expiresAt) {
				delete(s.backfillCache, k)
			}
		}
		if len(s.backfillCache) >= maxBackfillCacheEntries {
			clear(s.backfillCache)
		}
	}
	s.backfillCache[key] = backfillCacheEntry{
		expiresAt: now.Add(backfillCacheTTL),
		samples:   samples,
	}
	s.backfillMu.Unlock()

	return samples
}

func sampleFromLog(log *model.Log) (AttemptSample, bool) {
	if log == nil || log.ChannelId <= 0 {
		return AttemptSample{}, false
	}
	modelName := strings.TrimSpace(log.ModelName)
	if modelName == "" {
		return AttemptSample{}, false
	}

	var other map[string]any
	if strings.TrimSpace(log.Other) != "" {
		_ = common.UnmarshalJsonStr(log.Other, &other)
	}

	latencyMs := int64(0)
	if log.UseTime > 0 {
		latencyMs = int64(log.UseTime) * 1000
	}

	if log.Type == model.LogTypeConsume {
		if emptyFailure, _ := other["empty_failure"].(bool); emptyFailure {
			return AttemptSample{
				ChannelId:    log.ChannelId,
				Model:        modelName,
				Success:      false,
				LatencyMs:    latencyMs,
				StatusCode:   0,
				ErrorCode:    "empty_failure",
				ErrorType:    "stream_error",
				ErrorMessage: "Empty upstream response",
				Timestamp:    log.CreatedAt,
			}, true
		}
		if ss, ok := other["stream_status"].(map[string]any); ok {
			if status, _ := ss["status"].(string); status == "error" {
				reason, _ := ss["end_reason"].(string)
				endErr, _ := ss["end_error"].(string)
				return AttemptSample{
					ChannelId:    log.ChannelId,
					Model:        modelName,
					Success:      false,
					LatencyMs:    latencyMs,
					StatusCode:   0,
					ErrorCode:    normalizeStreamErrorCode("", reason),
					ErrorType:    "stream_error",
					ErrorMessage: truncateMessage(common.PublicErrorText(endErr)),
					Timestamp:    log.CreatedAt,
				}, true
			}
		}
		return AttemptSample{
			ChannelId: log.ChannelId,
			Model:     modelName,
			Success:   true,
			LatencyMs: latencyMs,
			Timestamp: log.CreatedAt,
		}, true
	}

	if log.Type == model.LogTypeError {
		statusCode := extractIntField(other["status_code"])
		errorCode, _ := other["error_code"].(string)
		errorType, _ := other["error_type"].(string)
		if statusCode == 0 {
			if match := statusCodeRegex.FindStringSubmatch(log.Content); len(match) == 2 {
				statusCode, _ = strconv.Atoi(match[1])
			}
		}
		if isIgnoredClientError(statusCode, errorCode, errorType) {
			return AttemptSample{}, false
		}
		return AttemptSample{
			ChannelId:    log.ChannelId,
			Model:        modelName,
			Success:      false,
			LatencyMs:    latencyMs,
			StatusCode:   statusCode,
			ErrorCode:    normalizeErrorCode(statusCode, errorCode, errorType),
			ErrorType:    strings.TrimSpace(errorType),
			ErrorMessage: truncateMessage(common.PublicErrorText(log.Content)),
			Timestamp:    log.CreatedAt,
		}, true
	}

	return AttemptSample{}, false
}

func mergeSamplesIntoBuckets(dst map[string]map[int64]*bucketData, samples []AttemptSample, bucketSeconds int64) {
	for _, sample := range samples {
		ts := alignBucket(sample.Timestamp, bucketSeconds)
		modelMap := dst[sample.Model]
		if modelMap == nil {
			modelMap = make(map[int64]*bucketData)
			dst[sample.Model] = modelMap
		}
		b := modelMap[ts]
		if b == nil {
			b = &bucketData{}
			modelMap[ts] = b
		}
		b.add(sample)
	}
}

func extractFailureDetails(info *relaycommon.RelayInfo, apiErr *types.NewAPIError, upstreamAddresses ...string) (int, string, string, string) {
	if apiErr != nil {
		root := unwrapAPIError(apiErr)
		statusCode := root.StatusCode
		oaiErr := root.ToOpenAIError()
		errorCode := strings.TrimSpace(string(root.GetErrorCode()))
		if oaiCode := strings.TrimSpace(fmt.Sprint(oaiErr.Code)); oaiCode != "" && oaiCode != "<nil>" && (errorCode == "" || errorCode == string(types.ErrorCodeBadResponseStatusCode)) {
			errorCode = oaiCode
		}
		errorType := strings.TrimSpace(cmp.Or(oaiErr.Type, string(root.GetErrorType())))
		rawMsg := root.MaskSensitiveErrorWithStatusCode(upstreamAddresses...)
		msg := truncateMessage(common.PublicErrorText(rawMsg))
		return statusCode, normalizeErrorCode(statusCode, errorCode, errorType), errorType, msg
	}

	if info != nil && info.StreamStatus != nil {
		snap := info.StreamStatus.OutcomeSnapshot()
		statusCode := snap.ErrorStatus
		errorCode := normalizeStreamErrorCode(snap.ErrorCode, string(snap.EndReason))
		errorType := strings.TrimSpace(cmp.Or(snap.ErrorType, "stream_error"))
		msg := ""
		if info.StreamStatus.EndError != nil {
			msg = truncateMessage(common.PublicErrorText(info.StreamStatus.EndError.Error()))
		} else if snap.IncompleteReason != "" {
			msg = snap.IncompleteReason
		} else if snap.EndReason != "" {
			msg = string(snap.EndReason)
		}
		return statusCode, errorCode, errorType, msg
	}

	return 0, "unknown_error", "unknown", ""
}

func unwrapAPIError(apiErr *types.NewAPIError) *types.NewAPIError {
	for apiErr != nil {
		var inner *types.NewAPIError
		if !errors.As(apiErr.Unwrap(), &inner) || inner == apiErr {
			return apiErr
		}
		apiErr = inner
	}
	return apiErr
}

func isIgnoredClientError(statusCode int, errorCode, errorType string) bool {
	code := strings.ToLower(strings.TrimSpace(errorCode))
	errType := strings.ToLower(strings.TrimSpace(errorType))
	for _, value := range []string{code, errType} {
		if strings.HasPrefix(value, "violation_fee.") {
			return true
		}
		switch value {
		case "invalid_api_key", "api_key_invalid", "api_key_expired", "api_key_service_blocked",
			"invalid_authentication", "authentication_error", "unauthenticated", "permission_denied",
			"permission_error", "insufficient_quota", "quota_exceeded", "resource_exhausted",
			"rate_limit_exceeded", "rate_limit_error", "overloaded_error", "server_error",
			"internal_error", "service_unavailable", "model_not_found":
			return false
		case "context_length_exceeded", "invalid_request", "invalid_request_error", "invalid_argument",
			"sensitive_words_detected", "prompt_blocked", "content_filter", "content_policy_violation",
			"safety", "insufficient_user_quota", "pre_consume_token_quota_failed", "bad_request_body",
			"read_request_body_failed", "convert_request_failed":
			return true
		}
	}
	switch statusCode {
	case 400, 405, 409, 413, 415, 422:
		return true
	}
	return false
}

func normalizeStreamErrorCode(code, endReason string) string {
	code = strings.TrimSpace(code)
	if code != "" {
		return code
	}
	switch strings.TrimSpace(endReason) {
	case string(relaycommon.StreamEndReasonTimeout):
		return "stream_timeout"
	case string(relaycommon.StreamEndReasonScannerErr):
		return "stream_scanner_error"
	case string(relaycommon.StreamEndReasonPanic):
		return "stream_panic"
	case string(relaycommon.StreamEndReasonEOF):
		return "stream_interrupted"
	default:
		return "stream_error"
	}
}

func normalizeErrorCode(statusCode int, errorCode, errorType string) string {
	code := strings.TrimSpace(errorCode)
	if code != "" {
		return code
	}
	if errType := strings.TrimSpace(errorType); errType != "" {
		return errType
	}
	if statusCode > 0 {
		return fmt.Sprintf("http_%d", statusCode)
	}
	return "unknown_error"
}

func makeErrorKey(statusCode int, errorCode string) string {
	return fmt.Sprintf("%d:%s", statusCode, errorCode)
}

func truncateMessage(msg string) string {
	msg = strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(msg, "\r", " "), "\n", " "))
	if msg == "" {
		return ""
	}
	runes := []rune(msg)
	if len(runes) <= maxSampleMessageRunes {
		return msg
	}
	return string(runes[:maxSampleMessageRunes-1]) + "…"
}

func parseConfiguredModels(channel *model.Channel) []string {
	if channel == nil {
		return nil
	}
	raw := channel.GetModels()
	seen := make(map[string]struct{}, len(raw))
	out := make([]string, 0, len(raw))
	for _, m := range raw {
		m = strings.TrimSpace(m)
		if m == "" {
			continue
		}
		if _, ok := seen[m]; ok {
			continue
		}
		seen[m] = struct{}{}
		out = append(out, m)
	}
	return out
}

func alignBucket(ts, bucketSeconds int64) int64 {
	if bucketSeconds <= 0 {
		return ts
	}
	return ts - ts%bucketSeconds
}

func extractIntField(raw any) int {
	switch v := raw.(type) {
	case int:
		return v
	case int64:
		return int(v)
	case float64:
		return int(v)
	case string:
		parsed, _ := strconv.Atoi(strings.TrimSpace(v))
		return parsed
	default:
		return 0
	}
}

func roundRatio(v float64) float64 {
	return math.Round(v*10000) / 10000
}

func roundRate(v float64) float64 {
	return math.Round(v*100) / 100
}

type timelineAccumulator struct {
	requests int64
	success  int64
	errors   int64
}

func timelineSlotIndex(ts, startTs, endTs int64, slots int) int {
	if slots <= 0 || endTs <= startTs {
		return -1
	}
	if ts < startTs {
		return 0
	}
	if ts >= endTs {
		return slots - 1
	}
	span := float64(endTs - startTs)
	idx := int(float64(ts-startTs) / span * float64(slots))
	return min(max(idx, 0), slots-1)
}

func buildEmptyTimeline(startTs, endTs int64, slots int) []TimelinePoint {
	return finalizeTimeline(startTs, endTs, make([]timelineAccumulator, slots))
}

func finalizeTimeline(startTs, endTs int64, acc []timelineAccumulator) []TimelinePoint {
	slots := len(acc)
	if slots == 0 {
		return []TimelinePoint{}
	}
	step := max((endTs-startTs)/int64(slots), 1)
	points := make([]TimelinePoint, slots)
	for i := range slots {
		slotTs := startTs + int64(i)*step
		point := TimelinePoint{
			Ts:            slotTs,
			TotalRequests: acc[i].requests,
			SuccessCount:  acc[i].success,
			ErrorCount:    acc[i].errors,
			SuccessRate:   -1,
		}
		if acc[i].requests > 0 {
			point.SuccessRate = roundRatio(float64(acc[i].success) / float64(acc[i].requests))
		}
		points[i] = point
	}
	return points
}

func buildErrorCodeStats(errorsMap map[string]*errorCounter, totalErrors int64, windowHours, windowMinutes float64, affectedModels map[string]map[string]struct{}) []ErrorCodeStat {
	if len(errorsMap) == 0 {
		return []ErrorCodeStat{}
	}
	stats := make([]ErrorCodeStat, 0, len(errorsMap))
	for key, entry := range errorsMap {
		if entry == nil || entry.count <= 0 {
			continue
		}
		share := 0.0
		if totalErrors > 0 {
			share = roundRatio(float64(entry.count) / float64(totalErrors))
		}
		affected := 0
		if affectedModels != nil {
			affected = len(affectedModels[key])
		}
		stats = append(stats, ErrorCodeStat{
			Key:             key,
			StatusCode:      entry.statusCode,
			ErrorCode:       entry.errorCode,
			ErrorType:       entry.errorType,
			Count:           entry.count,
			Share:           share,
			ErrorsPerHour:   roundRate(float64(entry.count) / windowHours),
			ErrorsPerMinute: roundRate(float64(entry.count) / windowMinutes),
			AffectedModels:  affected,
			LastOccurredAt:  entry.lastOccurredAt,
			SampleMessage:   entry.sampleMessage,
		})
	}
	slices.SortFunc(stats, func(a, b ErrorCodeStat) int {
		if c := cmp.Compare(b.Count, a.Count); c != 0 {
			return c
		}
		if c := cmp.Compare(b.LastOccurredAt, a.LastOccurredAt); c != 0 {
			return c
		}
		return cmp.Compare(a.Key, b.Key)
	})
	return stats
}

func modelStatusRank(status HealthStatus) int {
	switch status {
	case StatusUnhealthy:
		return 0
	case StatusDegraded:
		return 1
	case StatusHealthy:
		return 2
	default:
		return 3
	}
}

func sortModelsForHealthReport(models []ModelHealth) {
	slices.SortFunc(models, func(a, b ModelHealth) int {
		if c := cmp.Compare(modelStatusRank(a.Status), modelStatusRank(b.Status)); c != 0 {
			return c
		}
		if c := cmp.Compare(b.ErrorCount, a.ErrorCount); c != 0 {
			return c
		}
		if c := cmp.Compare(b.TotalRequests, a.TotalRequests); c != 0 {
			return c
		}
		return cmp.Compare(a.ModelName, b.ModelName)
	})
}
