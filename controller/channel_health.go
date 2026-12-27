package controller

import (
	"cmp"
	"context"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	channelhealth "github.com/QuantumNous/new-api/pkg/channel_health"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"golang.org/x/sync/singleflight"
)

const (
	maxChannelHealthSummaryIDs        = 200
	maxChannelHealthAdminBodyBytes    = int64(1 << 20)
	maxPublicHealthGroupFilterBytes   = 1024
	maxPublicHealthGroupFilterCount   = 30
	publicGroupHealthCacheTTL         = 10 * time.Second
	maxPublicGroupHealthCacheEntries  = 128
	publicGroupHealthTimezoneStepMins = 15
	publicGroupHealthQueryTimeout     = 15 * time.Second
)

// GetChannelHealth returns per-model recent success rates, error frequency,
// error code breakdown, and health timeline for a single channel.
func GetChannelHealth(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid channel ID"))
		return
	}

	channel, err := model.GetChannelById(id, false)
	if err != nil || channel == nil {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Channel does not exist"))
		return
	}

	window := strings.TrimSpace(c.Query("window"))
	loc := parseChannelHealthTimezone(c.Query("tz_offset"))
	report := channelhealth.DefaultStore().QueryChannelHealthInLocation(c.Request.Context(), channel, window, c.GetInt("role"), loc)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    report,
	})
}

// GetChannelsHealthSummary returns health summaries for either explicit channel
// IDs (when `ids` is provided) or all channels (for the standalone Channel
// Health admin page), sorted by severity and error volume.
func GetChannelsHealthSummary(c *gin.Context) {
	rawIDs := strings.TrimSpace(c.Query("ids"))
	spec := channelhealth.ResolveWindow(strings.TrimSpace(c.Query("window")))
	loc := parseChannelHealthTimezone(c.Query("tz_offset"))

	var channelIDs []int
	channelMeta := make(map[int]*model.Channel)

	if rawIDs == "" {
		var channels []*model.Channel
		if err := model.DB.WithContext(c.Request.Context()).
			Select("id", "name", "type", "status", "group", "tag", "auto_ban", "models", "other_info").
			Order("id DESC").
			Find(&channels).Error; err != nil {
			common.ApiErrorStatus(c, http.StatusInternalServerError, err)
			return
		}
		channelIDs = make([]int, 0, len(channels))
		for _, ch := range channels {
			if ch == nil || ch.Id <= 0 {
				continue
			}
			channelIDs = append(channelIDs, ch.Id)
			channelMeta[ch.Id] = ch
		}
	} else {
		seen := make(map[int]struct{})
		channelIDs = make([]int, 0, 16)
		for token := range strings.SplitSeq(rawIDs, ",") {
			id, err := strconv.Atoi(strings.TrimSpace(token))
			if err != nil || id <= 0 {
				continue
			}
			if _, ok := seen[id]; ok {
				continue
			}
			seen[id] = struct{}{}
			channelIDs = append(channelIDs, id)
			if len(channelIDs) >= maxChannelHealthSummaryIDs {
				break
			}
		}
	}

	items := channelhealth.DefaultStore().QueryChannelsSummaryInLocation(c.Request.Context(), channelIDs, spec.Name, c.GetInt("role"), loc)
	ordered := make([]channelhealth.ChannelHealthSummary, 0, len(channelIDs))
	for _, id := range channelIDs {
		summary := items[id]
		if ch, ok := channelMeta[id]; ok {
			summary.ChannelName = ch.Name
			summary.ChannelType = ch.Type
			summary.ChannelStatus = ch.Status
			summary.Groups = normalizeTextTestChannelGroups(ch.GetGroups())
			if ch.Tag != nil {
				summary.Tag = strings.TrimSpace(*ch.Tag)
			}
			summary.AutoBan = ch.GetAutoBan()
			summary.StatusReason = ch.GetStatusReason()
			summary.AutoEnableAt = ch.GetHealthAutoEnableAt()
			summary.DisabledModelsCount = len(ch.GetDisabledModels())
			summary.TotalModels = len(ch.GetModels())
			if rawIDs != "" {
				items[id] = summary
			}
		}
		ordered = append(ordered, summary)
	}

	slices.SortFunc(ordered, func(a, b channelhealth.ChannelHealthSummary) int {
		if r := cmp.Compare(channelSummaryRank(a.Status), channelSummaryRank(b.Status)); r != 0 {
			return r
		}
		if r := cmp.Compare(b.ErrorCount, a.ErrorCount); r != 0 {
			return r
		}
		if r := cmp.Compare(b.TotalRequests, a.TotalRequests); r != 0 {
			return r
		}
		return cmp.Compare(a.ChannelId, b.ChannelId)
	})

	now := time.Now()
	if loc != nil {
		now = now.In(loc)
	}
	windowStart, windowEnd, windowSeconds := channelhealth.WindowBounds(spec, now)

	respData := gin.H{
		"window":         spec.Name,
		"window_start":   windowStart,
		"window_end":     windowEnd,
		"window_seconds": windowSeconds,
		"bucket_seconds": spec.BucketSeconds,
		"channels":       ordered,
	}
	if rawIDs != "" {
		respData["items"] = items
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    respData,
	})
}

// PublicGroupHealthTimelinePoint represents one time bucket in a group's
// public availability strip. Buckets with zero traffic default to healthy
// (100% success rate). Raw traffic counts are intentionally omitted.
type PublicGroupHealthTimelinePoint struct {
	Ts                 int64                      `json:"ts"`
	Status             channelhealth.HealthStatus `json:"status"`
	SuccessRate        float64                    `json:"success_rate"`
	SuccessRatePercent float64                    `json:"success_rate_percent"`
}

// PublicGroupHealthItem represents the public, non-sensitive health and
// success rate summary for a single publicly usable group.
type PublicGroupHealthItem struct {
	Group              string                           `json:"group"`
	Description        string                           `json:"description,omitempty"`
	Status             channelhealth.HealthStatus       `json:"status"`
	SuccessRate        float64                          `json:"success_rate"`
	SuccessRatePercent float64                          `json:"success_rate_percent"`
	AvgLatencyMs       float64                          `json:"avg_latency_ms"`
	Timeline           []PublicGroupHealthTimelinePoint `json:"timeline"`
}

// PublicGroupHealthSummaryResponse is returned by GET /api/channel/health/groups.
type PublicGroupHealthSummaryResponse struct {
	Window                    string                           `json:"window"`
	WindowStart               int64                            `json:"window_start"`
	WindowEnd                 int64                            `json:"window_end"`
	WindowSeconds             int64                            `json:"window_seconds"`
	BucketSeconds             int64                            `json:"bucket_seconds"`
	GeneratedAt               int64                            `json:"generated_at"`
	OverallStatus             channelhealth.HealthStatus       `json:"overall_status"`
	OverallSuccessRate        float64                          `json:"overall_success_rate"`
	OverallSuccessRatePercent float64                          `json:"overall_success_rate_percent"`
	OverallAvgLatencyMs       float64                          `json:"overall_avg_latency_ms"`
	TotalGroups               int                              `json:"total_groups"`
	HealthyGroups             int                              `json:"healthy_groups"`
	DegradedGroups            int                              `json:"degraded_groups"`
	UnhealthyGroups           int                              `json:"unhealthy_groups"`
	OverallTimeline           []PublicGroupHealthTimelinePoint `json:"overall_timeline"`
	Groups                    []PublicGroupHealthItem          `json:"groups"`
}

type publicTimelineAccumulator struct {
	total   int64
	success int64
	errors  int64
}

type publicGroupHealthCachedGroup struct {
	item       PublicGroupHealthItem
	hasTraffic bool
	channelIDs []int
}

type publicGroupHealthCacheEntry struct {
	window          string
	windowStart     int64
	windowEnd       int64
	windowSeconds   int64
	bucketSeconds   int64
	generatedAt     int64
	slotTimestamps  []int64
	groups          []publicGroupHealthCachedGroup
	channelSummary  map[int]channelhealth.ChannelHealthSummary
	defaultResponse PublicGroupHealthSummaryResponse
	expiresAt       time.Time
}

var (
	publicGroupHealthCacheMu sync.RWMutex
	publicGroupHealthCache   = make(map[string]*publicGroupHealthCacheEntry)
	publicGroupHealthFlight  singleflight.Group
)

func resetPublicGroupHealthCache() {
	publicGroupHealthCacheMu.Lock()
	clear(publicGroupHealthCache)
	publicGroupHealthCacheMu.Unlock()
}

func buildPublicSlotTimestamps(windowStart, windowEnd int64, count int) []int64 {
	if count <= 0 {
		count = 24
	}
	span := max(windowEnd-windowStart, int64(1))
	out := make([]int64, count)
	for i := range count {
		out[i] = windowStart + (span*int64(i))/int64(count)
	}
	return out
}

func publicTimelineSlotIndex(ts, windowStart, windowEnd int64, count int) int {
	if count <= 1 {
		return 0
	}
	if ts <= windowStart {
		return 0
	}
	if ts >= windowEnd {
		return count - 1
	}
	span := max(windowEnd-windowStart, int64(1))
	idx := int(((ts - windowStart) * int64(count)) / span)
	return min(max(idx, 0), count-1)
}

func buildPublicHealthTimeline(
	slotTimestamps []int64,
	slots []publicTimelineAccumulator,
) []PublicGroupHealthTimelinePoint {
	points := make([]PublicGroupHealthTimelinePoint, 0, len(slotTimestamps))
	for i, ts := range slotTimestamps {
		acc := slots[i]
		if acc.total <= 0 {
			points = append(points, PublicGroupHealthTimelinePoint{
				Ts:                 ts,
				Status:             channelhealth.StatusHealthy,
				SuccessRate:        1,
				SuccessRatePercent: 100,
			})
			continue
		}
		rate := float64(acc.success) / float64(acc.total)
		points = append(points, PublicGroupHealthTimelinePoint{
			Ts:                 ts,
			Status:             channelhealth.ClassifyHealthStatus(acc.total, acc.success),
			SuccessRate:        math.Round(rate*1000000) / 1000000,
			SuccessRatePercent: math.Round(rate*10000) / 100,
		})
	}
	return points
}

func accumulateChannelTimeline(
	slots []publicTimelineAccumulator,
	slotTimestamps []int64,
	timeline []channelhealth.TimelinePoint,
	windowStart, windowEnd int64,
) {
	count := len(slots)
	if count == 0 || len(timeline) == 0 {
		return
	}
	if len(timeline) == count {
		for i, pt := range timeline {
			if pt.Ts > 0 {
				slotTimestamps[i] = pt.Ts
			}
			if pt.TotalRequests <= 0 {
				continue
			}
			slots[i].total += pt.TotalRequests
			slots[i].success += pt.SuccessCount
			slots[i].errors += pt.ErrorCount
		}
		return
	}
	for _, pt := range timeline {
		if pt.TotalRequests <= 0 {
			continue
		}
		idx := publicTimelineSlotIndex(pt.Ts, windowStart, windowEnd, count)
		slots[idx].total += pt.TotalRequests
		slots[idx].success += pt.SuccessCount
		slots[idx].errors += pt.ErrorCount
	}
}

func resolvePublicHealthCacheKey(spec channelhealth.WindowSpec, rawOffset string) (string, *time.Location) {
	if !spec.CalendarToday {
		return spec.Name, nil
	}
	trimmed := strings.TrimSpace(rawOffset)
	if trimmed == "" {
		_, offsetSec := time.Now().Zone()
		quantized := ((offsetSec / 60) / publicGroupHealthTimezoneStepMins) * publicGroupHealthTimezoneStepMins
		return spec.Name + ":" + strconv.Itoa(quantized), time.FixedZone("client", quantized*60)
	}
	offsetMinutes, err := strconv.Atoi(trimmed)
	if err != nil || offsetMinutes < operation_setting.MinTimezoneOffsetMinutes || offsetMinutes > operation_setting.MaxTimezoneOffsetMinutes {
		_, offsetSec := time.Now().Zone()
		quantized := ((offsetSec / 60) / publicGroupHealthTimezoneStepMins) * publicGroupHealthTimezoneStepMins
		return spec.Name + ":" + strconv.Itoa(quantized), time.FixedZone("client", quantized*60)
	}
	quantized := (offsetMinutes / publicGroupHealthTimezoneStepMins) * publicGroupHealthTimezoneStepMins
	return spec.Name + ":" + strconv.Itoa(quantized), time.FixedZone("client", quantized*60)
}

func buildPublicGroupHealthResponseFromEntry(
	entry *publicGroupHealthCacheEntry,
	filterGroups map[string]struct{},
) PublicGroupHealthSummaryResponse {
	if len(filterGroups) == 0 {
		return entry.defaultResponse
	}

	items := make([]PublicGroupHealthItem, 0, min(len(filterGroups), len(entry.groups)))
	healthyGroups := 0
	degradedGroups := 0
	unhealthyGroups := 0
	seenChannel := make(map[int]struct{})
	matchedChannelIDs := make([]int, 0)

	for _, g := range entry.groups {
		if _, ok := filterGroups[g.item.Group]; !ok {
			continue
		}
		items = append(items, g.item)
		switch g.item.Status {
		case channelhealth.StatusUnhealthy:
			unhealthyGroups++
		case channelhealth.StatusDegraded:
			degradedGroups++
		default:
			healthyGroups++
		}
		for _, chID := range g.channelIDs {
			if _, dup := seenChannel[chID]; !dup {
				seenChannel[chID] = struct{}{}
				matchedChannelIDs = append(matchedChannelIDs, chID)
			}
		}
	}

	var overallTotal, overallSuccess int64
	var overallWeightedLatency float64
	var overallLatencyWeight int64
	slotTimestamps := slices.Clone(entry.slotTimestamps)
	overallTimelineSlots := make([]publicTimelineAccumulator, len(slotTimestamps))

	for _, chID := range matchedChannelIDs {
		s := entry.channelSummary[chID]
		overallTotal += s.TotalRequests
		overallSuccess += s.SuccessCount
		if s.TotalRequests > 0 && s.AvgLatencyMs > 0 {
			overallWeightedLatency += float64(s.AvgLatencyMs) * float64(s.TotalRequests)
			overallLatencyWeight += s.TotalRequests
		}
		accumulateChannelTimeline(overallTimelineSlots, slotTimestamps, s.Timeline, entry.windowStart, entry.windowEnd)
	}

	overallStatus := channelhealth.StatusHealthy
	overallRate := 1.0
	overallPercent := 100.0
	overallAvgLatency := 0.0
	if overallTotal > 0 {
		overallRate = float64(overallSuccess) / float64(overallTotal)
		overallPercent = math.Round(overallRate*10000) / 100
		overallStatus = channelhealth.ClassifyHealthStatus(overallTotal, overallSuccess)
		if overallLatencyWeight > 0 {
			overallAvgLatency = math.Round((overallWeightedLatency/float64(overallLatencyWeight))*10) / 10
		}
	}

	return PublicGroupHealthSummaryResponse{
		Window:                    entry.window,
		WindowStart:               entry.windowStart,
		WindowEnd:                 entry.windowEnd,
		WindowSeconds:             entry.windowSeconds,
		BucketSeconds:             entry.bucketSeconds,
		GeneratedAt:               entry.generatedAt,
		OverallStatus:             overallStatus,
		OverallSuccessRate:        math.Round(overallRate*1000000) / 1000000,
		OverallSuccessRatePercent: overallPercent,
		OverallAvgLatencyMs:       overallAvgLatency,
		TotalGroups:               len(items),
		HealthyGroups:             healthyGroups,
		DegradedGroups:            degradedGroups,
		UnhealthyGroups:           unhealthyGroups,
		OverallTimeline:           buildPublicHealthTimeline(slotTimestamps, overallTimelineSlots),
		Groups:                    items,
	}
}

func computePublicGroupHealthSnapshot(spec channelhealth.WindowSpec, loc *time.Location) (*publicGroupHealthCacheEntry, error) {
	ctx, cancel := context.WithTimeout(context.Background(), publicGroupHealthQueryTimeout)
	defer cancel()

	// Strictly expose only publicly usable groups configured for anonymous/standard
	// users, preventing enumeration of internal, VIP-only, or hidden channel groups.
	publicGroups := service.GetUserUsableGroups("")

	type groupBucket struct {
		channelIDs []int
	}
	buckets := make(map[string]*groupBucket, len(publicGroups))
	for rawName := range publicGroups {
		name := strings.TrimSpace(rawName)
		if name == "" || strings.EqualFold(name, "auto") {
			continue
		}
		buckets[name] = &groupBucket{}
	}

	var channels []*model.Channel
	if len(buckets) > 0 {
		if err := model.DB.WithContext(ctx).
			Select("id", "group").
			Where("status = ?", common.ChannelStatusEnabled).
			Find(&channels).Error; err != nil {
			return nil, err
		}
	}

	matchedChannelIDs := make([]int, 0, len(channels))
	seenChannel := make(map[int]struct{}, len(channels))
	for _, ch := range channels {
		if ch == nil || ch.Id <= 0 {
			continue
		}
		matchedAny := false
		for _, g := range normalizeTextTestChannelGroups(ch.GetGroups()) {
			b, allowed := buckets[g]
			if !allowed {
				continue
			}
			b.channelIDs = append(b.channelIDs, ch.Id)
			matchedAny = true
		}
		if matchedAny {
			if _, dup := seenChannel[ch.Id]; !dup {
				seenChannel[ch.Id] = struct{}{}
				matchedChannelIDs = append(matchedChannelIDs, ch.Id)
			}
		}
	}

	summaries := channelhealth.DefaultStore().QueryChannelsSummaryInLocation(
		ctx,
		matchedChannelIDs,
		spec.Name,
		common.RoleCommonUser,
		loc,
	)

	now := time.Now()
	if loc != nil {
		now = now.In(loc)
	}
	windowStart, windowEnd, windowSeconds := channelhealth.WindowBounds(spec, now)
	timelineSlotsCount := max(spec.TimelineBuckets, 1)
	displayBucketSeconds := max(windowSeconds/int64(timelineSlotsCount), int64(60))
	slotTimestamps := buildPublicSlotTimestamps(windowStart, windowEnd, timelineSlotsCount)

	cachedGroups := make([]publicGroupHealthCachedGroup, 0, len(buckets))
	healthyGroups := 0
	degradedGroups := 0
	unhealthyGroups := 0

	for groupName, b := range buckets {
		var totalReq, successCount int64
		var weightedLatency float64
		var latencyWeight int64
		groupTimelineSlots := make([]publicTimelineAccumulator, timelineSlotsCount)

		for _, chID := range b.channelIDs {
			s := summaries[chID]
			totalReq += s.TotalRequests
			successCount += s.SuccessCount
			if s.TotalRequests > 0 && s.AvgLatencyMs > 0 {
				weightedLatency += float64(s.AvgLatencyMs) * float64(s.TotalRequests)
				latencyWeight += s.TotalRequests
			}
			accumulateChannelTimeline(groupTimelineSlots, slotTimestamps, s.Timeline, windowStart, windowEnd)
		}

		var (
			status             channelhealth.HealthStatus
			successRate        float64
			successRatePercent float64
			hasTraffic         bool
			avgLatencyMs       float64
		)
		if totalReq == 0 {
			status = channelhealth.StatusHealthy
			successRate = 1
			successRatePercent = 100
			hasTraffic = false
		} else {
			hasTraffic = true
			successRate = float64(successCount) / float64(totalReq)
			successRatePercent = math.Round(successRate*10000) / 100
			status = channelhealth.ClassifyHealthStatus(totalReq, successCount)
			if latencyWeight > 0 {
				avgLatencyMs = math.Round((weightedLatency/float64(latencyWeight))*10) / 10
			}
		}

		switch status {
		case channelhealth.StatusUnhealthy:
			unhealthyGroups++
		case channelhealth.StatusDegraded:
			degradedGroups++
		default:
			healthyGroups++
		}

		desc := strings.TrimSpace(publicGroups[groupName])
		if desc == groupName {
			desc = ""
		}

		cachedGroups = append(cachedGroups, publicGroupHealthCachedGroup{
			item: PublicGroupHealthItem{
				Group:              groupName,
				Description:        desc,
				Status:             status,
				SuccessRate:        math.Round(successRate*1000000) / 1000000,
				SuccessRatePercent: successRatePercent,
				AvgLatencyMs:       avgLatencyMs,
				Timeline:           buildPublicHealthTimeline(slotTimestamps, groupTimelineSlots),
			},
			hasTraffic: hasTraffic,
			channelIDs: b.channelIDs,
		})
	}

	slices.SortFunc(cachedGroups, func(a, b publicGroupHealthCachedGroup) int {
		if r := cmp.Compare(channelSummaryRank(a.item.Status), channelSummaryRank(b.item.Status)); r != 0 {
			return r
		}
		if a.hasTraffic != b.hasTraffic {
			if a.hasTraffic {
				return -1
			}
			return 1
		}
		return cmp.Compare(a.item.Group, b.item.Group)
	})

	items := make([]PublicGroupHealthItem, len(cachedGroups))
	for i, g := range cachedGroups {
		items[i] = g.item
	}

	var overallTotal, overallSuccess int64
	var overallWeightedLatency float64
	var overallLatencyWeight int64
	overallTimelineSlots := make([]publicTimelineAccumulator, timelineSlotsCount)

	for _, chID := range matchedChannelIDs {
		s := summaries[chID]
		overallTotal += s.TotalRequests
		overallSuccess += s.SuccessCount
		if s.TotalRequests > 0 && s.AvgLatencyMs > 0 {
			overallWeightedLatency += float64(s.AvgLatencyMs) * float64(s.TotalRequests)
			overallLatencyWeight += s.TotalRequests
		}
		accumulateChannelTimeline(overallTimelineSlots, slotTimestamps, s.Timeline, windowStart, windowEnd)
	}

	overallStatus := channelhealth.StatusHealthy
	overallRate := 1.0
	overallPercent := 100.0
	overallAvgLatency := 0.0
	if overallTotal > 0 {
		overallRate = float64(overallSuccess) / float64(overallTotal)
		overallPercent = math.Round(overallRate*10000) / 100
		overallStatus = channelhealth.ClassifyHealthStatus(overallTotal, overallSuccess)
		if overallLatencyWeight > 0 {
			overallAvgLatency = math.Round((overallWeightedLatency/float64(overallLatencyWeight))*10) / 10
		}
	}

	entry := &publicGroupHealthCacheEntry{
		window:         spec.Name,
		windowStart:    windowStart,
		windowEnd:      windowEnd,
		windowSeconds:  windowSeconds,
		bucketSeconds:  displayBucketSeconds,
		generatedAt:    now.Unix(),
		slotTimestamps: slotTimestamps,
		groups:         cachedGroups,
		channelSummary: summaries,
		defaultResponse: PublicGroupHealthSummaryResponse{
			Window:                    spec.Name,
			WindowStart:               windowStart,
			WindowEnd:                 windowEnd,
			WindowSeconds:             windowSeconds,
			BucketSeconds:             displayBucketSeconds,
			GeneratedAt:               now.Unix(),
			OverallStatus:             overallStatus,
			OverallSuccessRate:        math.Round(overallRate*1000000) / 1000000,
			OverallSuccessRatePercent: overallPercent,
			OverallAvgLatencyMs:       overallAvgLatency,
			TotalGroups:               len(items),
			HealthyGroups:             healthyGroups,
			DegradedGroups:            degradedGroups,
			UnhealthyGroups:           unhealthyGroups,
			OverallTimeline:           buildPublicHealthTimeline(slotTimestamps, overallTimelineSlots),
			Groups:                    items,
		},
		expiresAt: time.Now().Add(publicGroupHealthCacheTTL),
	}
	return entry, nil
}

func loadPublicGroupHealthSnapshot(cacheKey string, spec channelhealth.WindowSpec, loc *time.Location) (*publicGroupHealthCacheEntry, error) {
	now := time.Now()
	publicGroupHealthCacheMu.RLock()
	if cached, ok := publicGroupHealthCache[cacheKey]; ok && now.Before(cached.expiresAt) {
		publicGroupHealthCacheMu.RUnlock()
		return cached, nil
	}
	publicGroupHealthCacheMu.RUnlock()

	val, err, _ := publicGroupHealthFlight.Do(cacheKey, func() (any, error) {
		checkNow := time.Now()
		publicGroupHealthCacheMu.RLock()
		if cached, ok := publicGroupHealthCache[cacheKey]; ok && checkNow.Before(cached.expiresAt) {
			publicGroupHealthCacheMu.RUnlock()
			return cached, nil
		}
		publicGroupHealthCacheMu.RUnlock()

		entry, err := computePublicGroupHealthSnapshot(spec, loc)
		if err != nil {
			return nil, err
		}

		publicGroupHealthCacheMu.Lock()
		if len(publicGroupHealthCache) >= maxPublicGroupHealthCacheEntries {
			for k, v := range publicGroupHealthCache {
				if !checkNow.Before(v.expiresAt) {
					delete(publicGroupHealthCache, k)
				}
			}
			if len(publicGroupHealthCache) >= maxPublicGroupHealthCacheEntries {
				var oldestKey string
				var oldestExp time.Time
				for k, v := range publicGroupHealthCache {
					if oldestKey == "" || v.expiresAt.Before(oldestExp) {
						oldestKey = k
						oldestExp = v.expiresAt
					}
				}
				if oldestKey != "" {
					delete(publicGroupHealthCache, oldestKey)
				}
			}
		}
		publicGroupHealthCache[cacheKey] = entry
		publicGroupHealthCacheMu.Unlock()
		return entry, nil
	})
	if err != nil {
		return nil, err
	}
	return val.(*publicGroupHealthCacheEntry), nil
}

// GetPublicGroupHealthSummary exposes a cached, sanitized group-level success
// rate overview suitable for public status pages and monitoring probes.
// Only publicly usable groups are included; internal channel names, IDs,
// channel counts, raw traffic volumes, and upstream error details are omitted.
func GetPublicGroupHealthSummary(c *gin.Context) {
	if middleware.IsHeaderNavPublic("status") {
		c.Header("Access-Control-Allow-Origin", "*")
	}

	spec := channelhealth.ResolveWindow(strings.TrimSpace(c.Query("window")))
	cacheKey, loc := resolvePublicHealthCacheKey(spec, c.Query("tz_offset"))

	var filterGroups map[string]struct{}
	rawGroupFilter := strings.TrimSpace(c.Query("group"))
	if rawGroupFilter == "" {
		rawGroupFilter = strings.TrimSpace(c.Query("groups"))
	}
	if len(rawGroupFilter) > maxPublicHealthGroupFilterBytes {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	if rawGroupFilter != "" {
		filterGroups = make(map[string]struct{})
		for token := range strings.SplitSeq(rawGroupFilter, ",") {
			name := strings.TrimSpace(token)
			if name == "" {
				continue
			}
			if len(filterGroups) >= maxPublicHealthGroupFilterCount {
				common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
				return
			}
			filterGroups[name] = struct{}{}
		}
	}

	entry, err := loadPublicGroupHealthSnapshot(cacheKey, spec, loc)
	if err != nil {
		common.SysError(common.LogText("failed to load public group health summary: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Service status temporarily unavailable"))
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    buildPublicGroupHealthResponseFromEntry(entry, filterGroups),
	})
}

// GetChannelHealthAutoBanConfig returns the current Channel Health auto-ban
// policy and recent automatic/manual ban & recovery events.
func GetChannelHealthAutoBanConfig(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"config": operation_setting.GetChannelHealthAutoBanSetting(),
			"events": service.GetChannelHealthAutoBanEvents(),
		},
	})
}

// UpdateChannelHealthAutoBanConfig validates and persists the Channel Health
// auto-ban policy to options so it survives restarts and syncs across nodes.
func UpdateChannelHealthAutoBanConfig(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxChannelHealthAdminBodyBytes)
	var req operation_setting.ChannelHealthAutoBanSetting
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	if err := operation_setting.ValidateChannelHealthAutoBanSetting(req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
		return
	}
	req = operation_setting.NormalizeChannelHealthAutoBanSetting(req)
	if err := model.UpdateOptionsBulk(req.ToOptionMap()); err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, err)
		return
	}
	operation_setting.SetChannelHealthAutoBanSetting(req)
	recordManageAudit(c, "channel_health.auto_ban_config_update", map[string]any{
		"window":                                 req.Window,
		"model_auto_ban_enabled":                 req.ModelAutoBanEnabled,
		"channel_auto_ban_enabled":               req.ChannelAutoBanEnabled,
		"disable_channel_when_all_models_banned": req.DisableChannelWhenAllModelsBanned,
		"respect_channel_auto_ban":               req.RespectChannelAutoBan,
	})
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"config": operation_setting.GetChannelHealthAutoBanSetting(),
			"events": service.GetChannelHealthAutoBanEvents(),
		},
	})
}

type evaluateChannelHealthAutoBanRequest struct {
	DryRun bool                                           `json:"dry_run"`
	Config *operation_setting.ChannelHealthAutoBanSetting `json:"config,omitempty"`
}

// EvaluateChannelHealthAutoBan runs either a dry-run preview or immediate
// enforcement of Channel Health auto-ban rules across all enabled channels.
func EvaluateChannelHealthAutoBan(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxChannelHealthAdminBodyBytes)
	var req evaluateChannelHealthAutoBanRequest
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
	}
	cfg := operation_setting.GetChannelHealthAutoBanSetting()
	if req.Config != nil {
		if err := operation_setting.ValidateChannelHealthAutoBanSetting(*req.Config); err != nil {
			common.ApiErrorStatus(c, http.StatusBadRequest, err)
			return
		}
		cfg = operation_setting.NormalizeChannelHealthAutoBanSetting(*req.Config)
	}

	result, err := service.EvaluateAllChannelsHealthAutoBan(c.Request.Context(), cfg, req.DryRun, c.GetInt("role"))
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, err)
		return
	}
	if !req.DryRun {
		recordManageAudit(c, "channel_health.auto_ban_evaluate", map[string]any{
			"window":          result.Window,
			"banned_models":   len(result.BannedModels),
			"banned_channels": len(result.BannedChannels),
		})
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    result,
	})
}

type updateChannelHealthModelStatusRequest struct {
	Model           string `json:"model"`
	Disabled        bool   `json:"disabled"`
	Reason          string `json:"reason"`
	CooldownMinutes int    `json:"cooldown_minutes"`
}

// UpdateChannelHealthModelStatus manually disables or restores a single model
// on a channel from the Channel Health page.
func UpdateChannelHealthModelStatus(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid channel ID"))
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxChannelHealthAdminBodyBytes)
	var req updateChannelHealthModelStatusRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	modelName := strings.TrimSpace(req.Model)
	if modelName == "" {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	channel, err := model.GetChannelById(id, false)
	if err != nil || channel == nil {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Channel does not exist"))
		return
	}

	var changed bool
	if req.Disabled {
		reason := strings.TrimSpace(req.Reason)
		if reason == "" {
			reason = "Manually disabled from Channel Health"
		}
		autoEnableAt := int64(0)
		if req.CooldownMinutes > 0 {
			cooldown := min(req.CooldownMinutes, operation_setting.MaxChannelHealthCooldownMins)
			autoEnableAt = time.Now().Unix() + int64(cooldown)*60
		}
		changed, err = model.DisableChannelModel(channel.Id, modelName, reason, model.ChannelModelBanSourceManual, autoEnableAt)
		if err != nil {
			common.ApiErrorStatus(c, http.StatusInternalServerError, err)
			return
		}
		if changed {
			service.RecordChannelHealthBanEvent(service.ChannelHealthBanEvent{
				Action:       "model_manual_banned",
				ChannelId:    channel.Id,
				ChannelName:  channel.Name,
				ModelName:    modelName,
				Reason:       reason,
				AutoEnableAt: autoEnableAt,
			})
		}
	} else {
		changed, err = model.EnableChannelModel(channel.Id, modelName)
		if err != nil {
			common.ApiErrorStatus(c, http.StatusInternalServerError, err)
			return
		}
		if changed {
			service.RecordChannelHealthBanEvent(service.ChannelHealthBanEvent{
				Action:      "model_manual_restored",
				ChannelId:   channel.Id,
				ChannelName: channel.Name,
				ModelName:   modelName,
				Reason:      "Manually restored from Channel Health",
			})
		}
	}

	recordManageAudit(c, "channel_health.model_status_update", map[string]any{
		"channel_id": channel.Id,
		"model":      modelName,
		"disabled":   req.Disabled,
		"changed":    changed,
	})
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"changed": changed,
		},
	})
}

type updateChannelHealthChannelStatusRequest struct {
	Enabled       bool   `json:"enabled"`
	Reason        string `json:"reason"`
	RestoreModels bool   `json:"restore_models"`
}

// UpdateChannelHealthChannelStatus manually disables or restores a channel from
// the Channel Health page, resetting its health auto-ban evaluation baseline on
// restore and optionally restoring all disabled models on the channel.
func UpdateChannelHealthChannelStatus(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid channel ID"))
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxChannelHealthAdminBodyBytes)
	var req updateChannelHealthChannelStatusRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	channel, err := model.GetChannelById(id, false)
	if err != nil || channel == nil {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Channel does not exist"))
		return
	}

	var changed bool
	restoredModels := 0
	if req.Enabled {
		if err := model.MarkChannelHealthRestored(channel.Id); err != nil {
			common.ApiErrorStatus(c, http.StatusInternalServerError, err)
			return
		}
		if req.RestoreModels {
			restoredModels, err = model.EnableAllChannelModels(channel.Id)
			if err != nil {
				common.ApiErrorStatus(c, http.StatusInternalServerError, err)
				return
			}
		}
		changed = model.UpdateChannelStatus(channel.Id, "", common.ChannelStatusEnabled, "")
		if changed || restoredModels > 0 {
			model.InitChannelCache()
			service.RecordChannelHealthBanEvent(service.ChannelHealthBanEvent{
				Action:      "channel_manual_restored",
				ChannelId:   channel.Id,
				ChannelName: channel.Name,
				Reason:      "Manually restored from Channel Health",
			})
		}
	} else {
		reason := strings.TrimSpace(req.Reason)
		if reason == "" {
			reason = "Manually disabled from Channel Health"
		}
		_ = model.SetChannelHealthAutoEnableAt(channel.Id, 0)
		changed = model.UpdateChannelStatus(channel.Id, "", common.ChannelStatusManuallyDisabled, reason)
		if changed {
			model.InitChannelCache()
			closeActiveChannelWebSockets([]int{channel.Id})
			service.RecordChannelHealthBanEvent(service.ChannelHealthBanEvent{
				Action:      "channel_manual_banned",
				ChannelId:   channel.Id,
				ChannelName: channel.Name,
				Reason:      reason,
			})
		}
	}

	recordManageAudit(c, "channel_health.channel_status_update", map[string]any{
		"channel_id":      channel.Id,
		"enabled":         req.Enabled,
		"restore_models":  req.RestoreModels,
		"restored_models": restoredModels,
		"changed":         changed,
	})
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"changed":         changed,
			"restored_models": restoredModels,
		},
	})
}

func parseChannelHealthTimezone(raw string) *time.Location {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	offsetMinutes, err := strconv.Atoi(trimmed)
	if err != nil {
		return nil
	}
	if offsetMinutes < operation_setting.MinTimezoneOffsetMinutes || offsetMinutes > operation_setting.MaxTimezoneOffsetMinutes {
		return nil
	}
	return time.FixedZone("client", offsetMinutes*60)
}

func channelSummaryRank(status channelhealth.HealthStatus) int {
	switch status {
	case channelhealth.StatusUnhealthy:
		return 0
	case channelhealth.StatusDegraded:
		return 1
	case channelhealth.StatusHealthy:
		return 2
	default:
		return 3
	}
}
