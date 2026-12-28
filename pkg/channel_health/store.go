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
	"gorm.io/gorm"
)

const (
	minuteBucketSeconds        = int64(60)
	fiveMinuteBucketSeconds    = int64(300)
	hourBucketSeconds          = int64(3600)
	fineHistorySeconds         = int64(6 * 3600)
	minuteRetentionSeconds     = int64(24 * 3600)
	hourRetentionSeconds       = int64(7 * 24 * 3600)
	maxErrorCodesPerBucket     = 32
	maxSampleMessageRunes      = 180
	cleanupIntervalRecords     = 512
	maxHistoricalErrorLogBatch = 50000
	historicalErrorLogPageSize = 2000
	historicalBackfillTimeout  = 20 * time.Second
	historicalErrorBackoff     = 5 * time.Minute
	otherErrorCodeBucketName   = "other"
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

func (b *bucketData) addConsumeAggregate(reqCount, sumUseTime, latencyCount, lastTs int64) {
	if reqCount <= 0 {
		return
	}
	b.requestCount += reqCount
	b.successCount += reqCount
	if sumUseTime > 0 && latencyCount > 0 {
		b.totalLatencyMs += sumUseTime * 1000
		b.latencyCount += latencyCount
	}
	if lastTs > b.lastRequestAt {
		b.lastRequestAt = lastTs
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

type historicalConsumeAggRow struct {
	ChannelId    int    `gorm:"column:channel_id"`
	ModelName    string `gorm:"column:model_name"`
	BucketTs     int64  `gorm:"column:bucket_ts"`
	ReqCount     int64  `gorm:"column:req_count"`
	SumUseTime   int64  `gorm:"column:sum_use_time"`
	LatencyCount int64  `gorm:"column:latency_count"`
	LastTs       int64  `gorm:"column:last_ts"`
}

type historicalErrorLogRow struct {
	Id        int64  `gorm:"column:id"`
	ChannelId int    `gorm:"column:channel_id"`
	ModelName string `gorm:"column:model_name"`
	UseTime   int    `gorm:"column:use_time"`
	CreatedAt int64  `gorm:"column:created_at"`
	Content   string `gorm:"column:content"`
	Other     string `gorm:"column:other"`
}

type errorLogOtherMeta struct {
	StatusCode any    `json:"status_code"`
	ErrorCode  string `json:"error_code"`
	ErrorType  string `json:"error_type"`
}

type Store struct {
	mu               sync.RWMutex
	channels         map[int]map[string]*modelSeries
	histChannels     map[int]map[string]*modelSeries
	histDB           *gorm.DB
	histCoveredFrom  int64
	histLastErrAt    time.Time
	histFillCh       chan struct{}
	processStartedAt int64
	recordOps        int64
	nowFunc          func() time.Time
}

func NewStore(nowFunc func() time.Time) *Store {
	if nowFunc == nil {
		nowFunc = time.Now
	}
	startedAt := nowFunc().Unix()
	return &Store{
		channels:         make(map[int]map[string]*modelSeries),
		histChannels:     make(map[int]map[string]*modelSeries),
		histCoveredFrom:  startedAt,
		processStartedAt: startedAt,
		nowFunc:          nowFunc,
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
	pruneChannelSeriesMap(s.channels, minCutoff, hourCutoff)
	pruneChannelSeriesMap(s.histChannels, minCutoff, hourCutoff)
}

func pruneChannelSeriesMap(channels map[int]map[string]*modelSeries, minCutoff, hourCutoff int64) {
	for channelId, models := range channels {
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
			delete(channels, channelId)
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

	if startTs < s.processStartedAt && model.LOG_DB != nil {
		s.ensureHistoricalLoaded(ctx, startTs)
	}
	perModelBuckets, hasBackfill := s.snapshotChannelBuckets(channel.Id, spec, alignedStart, endTs, true)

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

// PublicTimelineSlot stores lightweight per-slot counts for public status
// snapshots without allocating error maps or per-model maps.
type PublicTimelineSlot struct {
	Requests int64
	Success  int64
}

// ChannelPublicMetrics holds flat channel-level aggregates used by the public
// status snapshot worker. It avoids copying per-model or error-code maps.
type ChannelPublicMetrics struct {
	TotalRequests  int64
	SuccessCount   int64
	TotalLatencyMs int64
	LatencyCount   int64
	Slots          []PublicTimelineSlot
}

// QueryChannelsPublicMetrics aggregates lightweight channel success/latency
// metrics and timeline slots in a single short RLock pass over in-memory
// buckets. It NEVER triggers database historical backfill, guaranteeing that
// public status snapshots cannot cause DB load or retry storms.
func (s *Store) QueryChannelsPublicMetrics(
	channelIds []int,
	spec WindowSpec,
	now time.Time,
) map[int]ChannelPublicMetrics {
	if now.IsZero() {
		now = s.nowFunc()
	}
	startTs, endTs, _ := WindowBounds(spec, now)
	alignedStart := alignBucket(startTs, spec.BucketSeconds)
	slotCount := max(spec.TimelineBuckets, 1)

	result := make(map[int]ChannelPublicMetrics, len(channelIds))
	if len(channelIds) == 0 {
		return result
	}

	s.mu.RLock()
	defer s.mu.RUnlock()

	includeHist := s.histDB == model.LOG_DB && len(s.histChannels) > 0

	accumulateModels := func(m *ChannelPublicMetrics, models map[string]*modelSeries) {
		for _, series := range models {
			srcBuckets := series.minuteBuckets
			if spec.UseHourBuckets {
				srcBuckets = series.hourBuckets
			}
			for ts, b := range srcBuckets {
				if ts < alignedStart || ts > endTs || b.requestCount == 0 {
					continue
				}
				m.TotalRequests += b.requestCount
				m.SuccessCount += b.successCount
				m.TotalLatencyMs += b.totalLatencyMs
				m.LatencyCount += b.latencyCount
				idx := timelineSlotIndex(ts, startTs, endTs, slotCount)
				if idx >= 0 && idx < slotCount {
					if m.Slots == nil {
						m.Slots = make([]PublicTimelineSlot, slotCount)
					}
					m.Slots[idx].Requests += b.requestCount
					m.Slots[idx].Success += b.successCount
				}
			}
		}
	}

	for _, channelId := range channelIds {
		if channelId <= 0 {
			continue
		}
		liveModels := s.channels[channelId]
		var histModels map[string]*modelSeries
		if includeHist {
			histModels = s.histChannels[channelId]
		}
		if len(liveModels) == 0 && len(histModels) == 0 {
			continue
		}
		var metrics ChannelPublicMetrics
		if len(liveModels) > 0 {
			accumulateModels(&metrics, liveModels)
		}
		if len(histModels) > 0 {
			accumulateModels(&metrics, histModels)
		}
		if metrics.TotalRequests > 0 {
			result[channelId] = metrics
		}
	}
	return result
}

// TriggerHistoricalBackfillAsync schedules a single non-blocking background
// historical backfill for the requested window if not already covered, running,
// or within the error backoff window.
func (s *Store) TriggerHistoricalBackfillAsync(windowRaw string) {
	db := model.LOG_DB
	if db == nil {
		return
	}
	spec := ResolveWindow(windowRaw)
	startTs, _, _ := WindowBounds(spec, s.nowFunc())
	if startTs >= s.processStartedAt {
		return
	}
	minRetentionStart := max(alignBucket(s.processStartedAt-hourRetentionSeconds, hourBucketSeconds), 0)
	if startTs < minRetentionStart {
		startTs = minRetentionStart
	}
	alignedNeed := alignBucket(startTs, hourBucketSeconds)
	if alignedNeed < minRetentionStart {
		alignedNeed = minRetentionStart
	}

	s.mu.RLock()
	alreadyCovered := s.histDB == db && s.histCoveredFrom <= alignedNeed
	inFlight := s.histFillCh != nil
	inBackoff := s.histDB == db && !s.histLastErrAt.IsZero() && s.nowFunc().Sub(s.histLastErrAt) < historicalErrorBackoff
	s.mu.RUnlock()
	if alreadyCovered || inFlight || inBackoff {
		return
	}

	go func() {
		defer func() {
			if r := recover(); r != nil {
				common.SysError(common.LogText("channel health historical warmup panic: %v", r))
			}
		}()
		s.ensureHistoricalLoaded(context.Background(), alignedNeed)
	}()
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

	if startTs < s.processStartedAt && model.LOG_DB != nil {
		s.ensureHistoricalLoaded(ctx, startTs)
	}

	result := make(map[int]ChannelHealthSummary, len(channelIds))
	for _, channelId := range channelIds {
		if channelId <= 0 {
			continue
		}
		perModelBuckets, _ := s.snapshotChannelBuckets(channelId, spec, alignedStart, endTs, true)

		overall := &bucketData{}
		overallTimeline := make([]timelineAccumulator, spec.TimelineBuckets)
		activeModels := 0
		unhealthyModels := 0
		degradedModels := 0

		for _, buckets := range perModelBuckets {
			modelAgg := &bucketData{}
			for bucketTs, b := range buckets {
				modelAgg.mergeFrom(b)
				overall.mergeFrom(b)

				idx := timelineSlotIndex(bucketTs, startTs, endTs, spec.TimelineBuckets)
				if idx >= 0 && idx < spec.TimelineBuckets {
					overallTimeline[idx].requests += b.requestCount
					overallTimeline[idx].success += b.successCount
					overallTimeline[idx].errors += b.errorCount
				}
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
			summary.Timeline = finalizeTimeline(startTs, endTs, overallTimeline)
			summary.SuccessRate = roundRatio(float64(overall.successCount) / float64(overall.requestCount))
			summary.ErrorRate = roundRatio(float64(overall.errorCount) / float64(overall.requestCount))
		}
		if overall.latencyCount > 0 {
			summary.AvgLatencyMs = overall.totalLatencyMs / overall.latencyCount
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

	if includeHistorical && startTs < s.processStartedAt && model.LOG_DB != nil {
		s.ensureHistoricalLoaded(ctx, startTs)
	}
	perModelBuckets, _ := s.snapshotChannelBuckets(channel.Id, spec, alignedStart, endTs, includeHistorical)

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

func (s *Store) snapshotChannelBuckets(channelId int, spec WindowSpec, alignedStart, endTs int64, includeHistorical bool) (map[string]map[int64]*bucketData, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	out := make(map[string]map[int64]*bucketData)
	hasHistorical := false

	mergeSeries := func(models map[string]*modelSeries, isHistorical bool) {
		for modelName, series := range models {
			srcBuckets := series.minuteBuckets
			if spec.UseHourBuckets {
				srcBuckets = series.hourBuckets
			}
			for ts, b := range srcBuckets {
				if ts < alignedStart || ts > endTs || b.requestCount == 0 {
					continue
				}
				if isHistorical {
					hasHistorical = true
				}
				dstMap := out[modelName]
				if dstMap == nil {
					dstMap = make(map[int64]*bucketData)
					out[modelName] = dstMap
				}
				dst := dstMap[ts]
				if dst == nil {
					dst = &bucketData{}
					dstMap[ts] = dst
				}
				dst.mergeFrom(b)
			}
		}
	}

	if len(s.channels[channelId]) > 0 {
		mergeSeries(s.channels[channelId], false)
	}
	if includeHistorical && s.histDB == model.LOG_DB && len(s.histChannels[channelId]) > 0 {
		mergeSeries(s.histChannels[channelId], true)
	}
	return out, hasHistorical
}

// ensureHistoricalLoaded populates immutable pre-startup historical buckets
// across all channels in a single deduplicated pass over the logs table using
// the existing (created_at, type) index. Because logs strictly older than
// processStartedAt never change, each covered time range is queried at most
// once per process lifetime.
func (s *Store) ensureHistoricalLoaded(ctx context.Context, needStartTs int64) {
	db := model.LOG_DB
	if db == nil || needStartTs >= s.processStartedAt {
		return
	}
	minRetentionStart := max(alignBucket(s.processStartedAt-hourRetentionSeconds, hourBucketSeconds), 0)
	if needStartTs < minRetentionStart {
		needStartTs = minRetentionStart
	}
	alignedNeed := alignBucket(needStartTs, hourBucketSeconds)
	if alignedNeed < minRetentionStart {
		alignedNeed = minRetentionStart
	}

	for {
		s.mu.Lock()
		if s.histDB != db {
			s.histDB = db
			s.histChannels = make(map[int]map[string]*modelSeries)
			s.histCoveredFrom = s.processStartedAt
			s.histLastErrAt = time.Time{}
		}
		if s.histCoveredFrom <= alignedNeed {
			s.mu.Unlock()
			return
		}
		if !s.histLastErrAt.IsZero() && s.nowFunc().Sub(s.histLastErrAt) < historicalErrorBackoff {
			s.mu.Unlock()
			return
		}
		if s.histFillCh != nil {
			waitCh := s.histFillCh
			s.mu.Unlock()
			if ctx == nil {
				<-waitCh
				continue
			}
			select {
			case <-waitCh:
				continue
			case <-ctx.Done():
				return
			}
		}

		fillCh := make(chan struct{})
		s.histFillCh = fillCh
		fetchStart := alignedNeed
		fetchEnd := s.histCoveredFrom - 1
		s.mu.Unlock()

		loaded, err := s.fetchHistoricalRange(db, fetchStart, fetchEnd)

		s.mu.Lock()
		if err != nil {
			s.histLastErrAt = s.nowFunc()
		} else {
			if s.histDB == db {
				mergeChannelSeriesMap(s.histChannels, loaded)
				if fetchStart < s.histCoveredFrom {
					s.histCoveredFrom = fetchStart
				}
				s.histLastErrAt = time.Time{}
			}
		}
		s.histFillCh = nil
		close(fillCh)
		s.mu.Unlock()
		return
	}
}

func (s *Store) fetchHistoricalRange(db *gorm.DB, fetchStart, fetchEnd int64) (map[int]map[string]*modelSeries, error) {
	if db == nil || fetchEnd < fetchStart {
		return nil, nil
	}
	queryCtx, cancel := context.WithTimeout(context.Background(), historicalBackfillTimeout)
	defer cancel()

	loaded := make(map[int]map[string]*modelSeries)
	fineCutoff := max(alignBucket(s.processStartedAt-fineHistorySeconds, hourBucketSeconds), 0)
	dayCutoff := max(alignBucket(s.processStartedAt-minuteRetentionSeconds, hourBucketSeconds), 0)

	// 1. Aggregate consume logs (type = 2) inside the DB without scanning content/other.
	// Use 60s buckets for the most recent 6h before startup, 300s for 6h..24h, and 3600s for 24h..7d.
	type aggRange struct {
		start         int64
		end           int64
		bucketSeconds int64
		fillMinute    bool
	}
	ranges := []aggRange{
		{start: max(fetchStart, fineCutoff), end: fetchEnd, bucketSeconds: minuteBucketSeconds, fillMinute: true},
		{start: max(fetchStart, dayCutoff), end: min(fetchEnd, fineCutoff-1), bucketSeconds: fiveMinuteBucketSeconds, fillMinute: true},
		{start: fetchStart, end: min(fetchEnd, dayCutoff-1), bucketSeconds: hourBucketSeconds, fillMinute: false},
	}
	for _, r := range ranges {
		if r.end < r.start {
			continue
		}
		if err := loadHistoricalConsumeAggregates(queryCtx, db, loaded, r.start, r.end, r.bucketSeconds, r.fillMinute); err != nil {
			return nil, err
		}
	}

	// 2. Stream only error logs (type = 5) with minimal column projection for error code breakdowns.
	if err := loadHistoricalErrorLogs(queryCtx, db, loaded, fetchStart, fetchEnd, dayCutoff); err != nil {
		return nil, err
	}
	return loaded, nil
}

func resolveLogDatabaseDialect(db *gorm.DB) common.DatabaseType {
	if db != nil && db.Dialector != nil {
		switch strings.ToLower(strings.TrimSpace(db.Dialector.Name())) {
		case "mysql":
			return common.DatabaseTypeMySQL
		case "postgres", "postgresql":
			return common.DatabaseTypePostgreSQL
		case "sqlite", "sqlite3":
			return common.DatabaseTypeSQLite
		case "clickhouse":
			return common.DatabaseTypeClickHouse
		}
	}
	if t := common.LogDatabaseType(); t != "" {
		return t
	}
	if t := common.MainDatabaseType(); t != "" {
		return t
	}
	return common.DatabaseTypeSQLite
}

func quoteLogColumn(dialect common.DatabaseType, col string) string {
	if dialect == common.DatabaseTypePostgreSQL {
		return `"` + col + `"`
	}
	return "`" + col + "`"
}

func normalizeHistoricalBucketSeconds(bucketSeconds int64) int64 {
	switch bucketSeconds {
	case minuteBucketSeconds, fiveMinuteBucketSeconds, hourBucketSeconds:
		return bucketSeconds
	default:
		return hourBucketSeconds
	}
}

func buildHistoricalConsumeSelectAndGroup(
	dialect common.DatabaseType,
	bucketSeconds int64,
) (selectClause string, groupClause string) {
	sec := normalizeHistoricalBucketSeconds(bucketSeconds)
	switch dialect {
	case common.DatabaseTypeMySQL:
		// MySQL >= 5.7.8: integer DIV + CAST(... AS SIGNED) avoids DECIMAL wire
		// formatting from SUM() and satisfies ONLY_FULL_GROUP_BY via bucket_ts alias.
		bucketExpr := fmt.Sprintf("CAST((created_at DIV %d) * %d AS SIGNED)", sec, sec)
		selectClause = "channel_id, model_name, " + bucketExpr + " AS bucket_ts, " +
			"COUNT(*) AS req_count, " +
			"CAST(COALESCE(SUM(CASE WHEN use_time > 0 THEN use_time ELSE 0 END), 0) AS SIGNED) AS sum_use_time, " +
			"CAST(COALESCE(SUM(CASE WHEN use_time > 0 THEN 1 ELSE 0 END), 0) AS SIGNED) AS latency_count, " +
			"CAST(COALESCE(MAX(created_at), 0) AS SIGNED) AS last_ts"
		groupClause = "channel_id, model_name, bucket_ts"
	case common.DatabaseTypePostgreSQL:
		bucketExpr := fmt.Sprintf("(created_at - MOD(created_at, %d))", sec)
		selectClause = "channel_id, model_name, " + bucketExpr + "::bigint AS bucket_ts, " +
			"COUNT(*)::bigint AS req_count, " +
			"COALESCE(SUM(CASE WHEN use_time > 0 THEN use_time ELSE 0 END), 0)::bigint AS sum_use_time, " +
			"COALESCE(SUM(CASE WHEN use_time > 0 THEN 1 ELSE 0 END), 0)::bigint AS latency_count, " +
			"COALESCE(MAX(created_at), 0)::bigint AS last_ts"
		groupClause = "channel_id, model_name, " + bucketExpr
	case common.DatabaseTypeClickHouse:
		bucketExpr := fmt.Sprintf("toInt64(intDiv(created_at, %d) * %d)", sec, sec)
		selectClause = "channel_id, model_name, " + bucketExpr + " AS bucket_ts, " +
			"toInt64(COUNT(*)) AS req_count, " +
			"toInt64(COALESCE(sumIf(use_time, use_time > 0), 0)) AS sum_use_time, " +
			"toInt64(countIf(use_time > 0)) AS latency_count, " +
			"toInt64(COALESCE(MAX(created_at), 0)) AS last_ts"
		groupClause = "channel_id, model_name, bucket_ts"
	default: // SQLite
		bucketExpr := fmt.Sprintf("(CAST(created_at AS INTEGER) - (CAST(created_at AS INTEGER) %% %d))", sec)
		selectClause = "channel_id, model_name, " + bucketExpr + " AS bucket_ts, " +
			"COUNT(*) AS req_count, " +
			"CAST(COALESCE(SUM(CASE WHEN use_time > 0 THEN use_time ELSE 0 END), 0) AS INTEGER) AS sum_use_time, " +
			"CAST(COALESCE(SUM(CASE WHEN use_time > 0 THEN 1 ELSE 0 END), 0) AS INTEGER) AS latency_count, " +
			"CAST(COALESCE(MAX(created_at), 0) AS INTEGER) AS last_ts"
		groupClause = "channel_id, model_name, bucket_ts"
	}
	return selectClause, groupClause
}

func nonIndexHijackingPositiveChannelPredicate(dialect common.DatabaseType) string {
	if dialect == common.DatabaseTypeClickHouse {
		return "channel_id > 0"
	}
	// Prevents MySQL InnoDB and SQLite query planners from choosing idx_logs_channel_id
	// over idx_created_at_type (created_at, type) on skewed historical log distributions.
	return "(channel_id + 0) > 0"
}

func loadHistoricalConsumeAggregates(
	ctx context.Context,
	db *gorm.DB,
	dst map[int]map[string]*modelSeries,
	startTs, endTs, bucketSeconds int64,
	fillMinute bool,
) error {
	dialect := resolveLogDatabaseDialect(db)
	selectClause, groupClause := buildHistoricalConsumeSelectAndGroup(dialect, bucketSeconds)
	typeCol := quoteLogColumn(dialect, "type")
	channelPred := nonIndexHijackingPositiveChannelPredicate(dialect)

	var rows []historicalConsumeAggRow
	err := db.WithContext(ctx).
		Table("logs").
		Select(selectClause).
		Where("created_at >= ? AND created_at <= ? AND "+typeCol+" = ? AND "+channelPred, startTs, endTs, model.LogTypeConsume).
		Group(groupClause).
		Find(&rows).Error
	if err != nil {
		return err
	}

	for _, row := range rows {
		if row.ChannelId <= 0 || row.ReqCount <= 0 {
			continue
		}
		modelName := strings.TrimSpace(row.ModelName)
		if modelName == "" {
			continue
		}
		series := ensureModelSeries(dst, row.ChannelId, modelName)
		if fillMinute {
			mb := ensureBucket(series.minuteBuckets, row.BucketTs)
			mb.addConsumeAggregate(row.ReqCount, row.SumUseTime, row.LatencyCount, row.LastTs)
		}
		hourTs := alignBucket(row.BucketTs, hourBucketSeconds)
		hb := ensureBucket(series.hourBuckets, hourTs)
		hb.addConsumeAggregate(row.ReqCount, row.SumUseTime, row.LatencyCount, row.LastTs)
	}
	return nil
}

func applyHistoricalErrorRows(
	dst map[int]map[string]*modelSeries,
	rows []historicalErrorLogRow,
	minuteCutoff int64,
) {
	for _, row := range rows {
		sample, ok := sampleFromErrorLogRow(row)
		if !ok {
			continue
		}
		series := ensureModelSeries(dst, sample.ChannelId, sample.Model)
		if sample.Timestamp >= minuteCutoff {
			minTs := alignBucket(sample.Timestamp, minuteBucketSeconds)
			ensureBucket(series.minuteBuckets, minTs).add(sample)
		}
		hourTs := alignBucket(sample.Timestamp, hourBucketSeconds)
		ensureBucket(series.hourBuckets, hourTs).add(sample)
	}
}

func loadHistoricalErrorLogs(
	ctx context.Context,
	db *gorm.DB,
	dst map[int]map[string]*modelSeries,
	startTs, endTs, minuteCutoff int64,
) error {
	dialect := resolveLogDatabaseDialect(db)
	typeCol := quoteLogColumn(dialect, "type")
	otherCol := quoteLogColumn(dialect, "other")
	channelPred := nonIndexHijackingPositiveChannelPredicate(dialect)

	if dialect == common.DatabaseTypeClickHouse {
		var page []historicalErrorLogRow
		err := db.WithContext(ctx).
			Table("logs").
			Select("id, channel_id, model_name, use_time, created_at, content, "+otherCol).
			Where("created_at >= ? AND created_at <= ? AND "+typeCol+" = ? AND "+channelPred, startTs, endTs, model.LogTypeError).
			Order("created_at DESC").
			Limit(maxHistoricalErrorLogBatch).
			Find(&page).Error
		if err != nil {
			return err
		}
		applyHistoricalErrorRows(dst, page, minuteCutoff)
		return nil
	}

	// Fetch in short keyset pages on (created_at DESC, id DESC) so SQLite/MySQL
	// connections and WAL read snapshots are released immediately before JSON and
	// regex parsing.
	selectCols := "id, channel_id, model_name, use_time, created_at, content, " + otherCol
	fetched := 0
	upperTs := endTs
	var cursorTs, cursorID int64
	hasCursor := false

	for fetched < maxHistoricalErrorLogBatch {
		limit := min(historicalErrorLogPageSize, maxHistoricalErrorLogBatch-fetched)
		query := db.WithContext(ctx).
			Table("logs").
			Select(selectCols)
		if !hasCursor {
			query = query.Where(
				"created_at >= ? AND created_at <= ? AND "+typeCol+" = ? AND "+channelPred,
				startTs, upperTs, model.LogTypeError,
			)
		} else {
			query = query.Where(
				"created_at >= ? AND created_at <= ? AND "+typeCol+" = ? AND "+channelPred+" AND (created_at < ? OR (created_at = ? AND id < ?))",
				startTs, upperTs, model.LogTypeError, cursorTs, cursorTs, cursorID,
			)
		}

		var page []historicalErrorLogRow
		if err := query.Order("created_at DESC, id DESC").Limit(limit).Find(&page).Error; err != nil {
			return err
		}
		if len(page) == 0 {
			break
		}

		applyHistoricalErrorRows(dst, page, minuteCutoff)
		fetched += len(page)
		if len(page) < limit {
			break
		}

		last := page[len(page)-1]
		upperTs = last.CreatedAt
		cursorTs = last.CreatedAt
		cursorID = last.Id
		hasCursor = true
	}
	return nil
}

func sampleFromErrorLogRow(row historicalErrorLogRow) (AttemptSample, bool) {
	if row.ChannelId <= 0 {
		return AttemptSample{}, false
	}
	modelName := strings.TrimSpace(row.ModelName)
	if modelName == "" {
		return AttemptSample{}, false
	}

	var meta errorLogOtherMeta
	if strings.TrimSpace(row.Other) != "" {
		_ = common.UnmarshalJsonStr(row.Other, &meta)
	}
	statusCode := extractIntField(meta.StatusCode)
	if statusCode == 0 && row.Content != "" {
		if match := statusCodeRegex.FindStringSubmatch(row.Content); len(match) == 2 {
			statusCode, _ = strconv.Atoi(match[1])
		}
	}
	if isIgnoredClientError(statusCode, meta.ErrorCode, meta.ErrorType) {
		return AttemptSample{}, false
	}

	latencyMs := int64(0)
	if row.UseTime > 0 {
		latencyMs = int64(row.UseTime) * 1000
	}
	return AttemptSample{
		ChannelId:    row.ChannelId,
		Model:        modelName,
		Success:      false,
		LatencyMs:    latencyMs,
		StatusCode:   statusCode,
		ErrorCode:    normalizeErrorCode(statusCode, meta.ErrorCode, meta.ErrorType),
		ErrorType:    strings.TrimSpace(meta.ErrorType),
		ErrorMessage: truncateMessage(common.PublicErrorText(row.Content)),
		Timestamp:    row.CreatedAt,
	}, true
}

func ensureModelSeries(channels map[int]map[string]*modelSeries, channelId int, modelName string) *modelSeries {
	models := channels[channelId]
	if models == nil {
		models = make(map[string]*modelSeries)
		channels[channelId] = models
	}
	series := models[modelName]
	if series == nil {
		series = &modelSeries{
			minuteBuckets: make(map[int64]*bucketData),
			hourBuckets:   make(map[int64]*bucketData),
		}
		models[modelName] = series
	}
	return series
}

func ensureBucket(buckets map[int64]*bucketData, ts int64) *bucketData {
	b := buckets[ts]
	if b == nil {
		b = &bucketData{}
		buckets[ts] = b
	}
	return b
}

func mergeChannelSeriesMap(dst, src map[int]map[string]*modelSeries) {
	for channelId, models := range src {
		for modelName, srcSeries := range models {
			dstSeries := ensureModelSeries(dst, channelId, modelName)
			for ts, b := range srcSeries.minuteBuckets {
				ensureBucket(dstSeries.minuteBuckets, ts).mergeFrom(b)
			}
			for ts, b := range srcSeries.hourBuckets {
				ensureBucket(dstSeries.hourBuckets, ts).mergeFrom(b)
			}
		}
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
