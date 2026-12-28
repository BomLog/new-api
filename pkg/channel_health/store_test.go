package channelhealth

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestStoreChannelHealthAggregationAndFiltering(t *testing.T) {
	baseNow := time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)
	now := baseNow
	store := NewStore(func() time.Time { return now })

	oldLogDB := model.LOG_DB
	model.LOG_DB = nil
	t.Cleanup(func() { model.LOG_DB = oldLogDB })

	channel := &model.Channel{
		Id:     7,
		Name:   "prod-openai",
		Status: common.ChannelStatusEnabled,
		Models: "gpt-4o,gpt-4o-mini,o3-mini",
	}

	// gpt-4o: 8 successes, 2 failures (429 rate limit) -> 80% (degraded)
	for i := range 8 {
		store.Record(AttemptSample{
			ChannelId: 7,
			Model:     "gpt-4o",
			Success:   true,
			LatencyMs: 500 + int64(i*10),
			Timestamp: baseNow.Add(-time.Duration(10-i) * time.Minute).Unix(),
		})
	}
	for i := range 2 {
		store.Record(AttemptSample{
			ChannelId:    7,
			Model:        "gpt-4o",
			Success:      false,
			LatencyMs:    120,
			StatusCode:   http.StatusTooManyRequests,
			ErrorCode:    "rate_limit_exceeded",
			ErrorType:    "upstream_error",
			ErrorMessage: "rate limit exceeded",
			Timestamp:    baseNow.Add(-time.Duration(3-i) * time.Minute).Unix(),
		})
	}

	// gpt-4o-mini: 1 success, 3 failures (2x 503 overloaded, 1x 429) -> 25% (unhealthy)
	store.Record(AttemptSample{
		ChannelId: 7,
		Model:     "gpt-4o-mini",
		Success:   true,
		LatencyMs: 300,
		Timestamp: baseNow.Add(-12 * time.Minute).Unix(),
	})
	for i := range 2 {
		store.Record(AttemptSample{
			ChannelId:    7,
			Model:        "gpt-4o-mini",
			Success:      false,
			LatencyMs:    800,
			StatusCode:   http.StatusServiceUnavailable,
			ErrorCode:    "overloaded_error",
			ErrorType:    "server_error",
			ErrorMessage: "upstream overloaded",
			Timestamp:    baseNow.Add(-time.Duration(5-i) * time.Minute).Unix(),
		})
	}
	store.Record(AttemptSample{
		ChannelId:    7,
		Model:        "gpt-4o-mini",
		Success:      false,
		LatencyMs:    150,
		StatusCode:   http.StatusTooManyRequests,
		ErrorCode:    "rate_limit_exceeded",
		ErrorType:    "upstream_error",
		ErrorMessage: "rpm exceeded",
		Timestamp:    baseNow.Add(-1 * time.Minute).Unix(),
	})

	// Unconfigured historical model with 2 successes
	for range 2 {
		store.Record(AttemptSample{
			ChannelId: 7,
			Model:     "gpt-3.5-turbo",
			Success:   true,
			LatencyMs: 200,
			Timestamp: baseNow.Add(-4 * time.Minute).Unix(),
		})
	}

	// Client errors & cancellations via RecordRelayAttempt must be ignored
	canceledCtx, cancel := context.WithCancel(context.Background())
	cancel()
	canceledErr := types.NewError(context.Canceled, types.ErrorCodeDoRequestFailed)
	store.RecordRelayAttempt(canceledCtx, 7, &relaycommon.RelayInfo{OriginModelName: "o3-mini"}, baseNow.Add(-time.Second), canceledErr)
	clientGoneInfo := &relaycommon.RelayInfo{OriginModelName: "o3-mini", StreamStatus: relaycommon.NewStreamStatus()}
	clientGoneInfo.StreamStatus.SetEndReason(relaycommon.StreamEndReasonClientGone, nil)
	store.RecordRelayAttempt(canceledCtx, 7, clientGoneInfo, baseNow.Add(-time.Second), nil)
	badReqErr := types.NewErrorWithStatusCode(errors.New("bad param"), types.ErrorCodeInvalidRequest, http.StatusBadRequest)
	store.RecordRelayAttempt(context.Background(), 7, &relaycommon.RelayInfo{OriginModelName: "o3-mini"}, baseNow.Add(-time.Second), badReqErr)

	// Stream timeout failure via RecordRelayAttempt must be captured
	timeoutInfo := &relaycommon.RelayInfo{
		OriginModelName: "gpt-4o-mini",
		StreamStatus:    relaycommon.NewStreamStatus(),
	}
	timeoutInfo.StreamStatus.SetEndReason(relaycommon.StreamEndReasonTimeout, context.DeadlineExceeded)
	store.RecordRelayAttempt(context.Background(), 7, timeoutInfo, baseNow.Add(-2*time.Second), nil)

	report := store.QueryChannelHealth(context.Background(), channel, Window1h, common.RoleAdminUser)
	assert.Equal(t, 7, report.ChannelId)
	assert.Equal(t, Window1h, report.Window)
	assert.Equal(t, int64(3600), report.WindowSeconds)
	assert.Equal(t, int64(17), report.TotalRequests)
	assert.Equal(t, int64(11), report.SuccessCount)
	assert.Equal(t, int64(6), report.ErrorCount)
	assert.InDelta(t, 11.0/17.0, report.SuccessRate, 0.001)
	assert.InDelta(t, 6.0, report.ErrorsPerHour, 0.01)
	assert.InDelta(t, 0.1, report.ErrorsPerMinute, 0.01)
	assert.Equal(t, StatusUnhealthy, report.Status)
	assert.Equal(t, 4, report.TotalModels)
	assert.Equal(t, 3, report.ActiveModels)
	assert.Equal(t, 1, report.HealthyModels)
	assert.Equal(t, 1, report.UnhealthyModels)
	assert.Equal(t, 1, report.DegradedModels)
	assert.Equal(t, 1, report.IdleModels)

	// Models sorted: unhealthy -> degraded -> healthy -> idle
	require.Len(t, report.Models, 4)
	assert.Equal(t, "gpt-4o-mini", report.Models[0].ModelName)
	assert.Equal(t, StatusUnhealthy, report.Models[0].Status)
	assert.Equal(t, int64(4), report.Models[0].ErrorCount)
	assert.True(t, report.Models[0].Configured)

	assert.Equal(t, "gpt-4o", report.Models[1].ModelName)
	assert.Equal(t, StatusDegraded, report.Models[1].Status)
	assert.Equal(t, int64(2), report.Models[1].ErrorCount)

	assert.Equal(t, "gpt-3.5-turbo", report.Models[2].ModelName)
	assert.Equal(t, StatusHealthy, report.Models[2].Status)
	assert.False(t, report.Models[2].Configured)

	assert.Equal(t, "o3-mini", report.Models[3].ModelName)
	assert.Equal(t, StatusIdle, report.Models[3].Status)
	assert.Equal(t, int64(0), report.Models[3].TotalRequests)

	// Error codes aggregated across models and sorted by count desc
	require.Len(t, report.ErrorCodes, 3)
	assert.Equal(t, http.StatusTooManyRequests, report.ErrorCodes[0].StatusCode)
	assert.Equal(t, "rate_limit_exceeded", report.ErrorCodes[0].ErrorCode)
	assert.Equal(t, int64(3), report.ErrorCodes[0].Count)
	assert.Equal(t, 2, report.ErrorCodes[0].AffectedModels)
	assert.InDelta(t, 0.5, report.ErrorCodes[0].Share, 0.001)

	assert.Equal(t, http.StatusServiceUnavailable, report.ErrorCodes[1].StatusCode)
	assert.Equal(t, "overloaded_error", report.ErrorCodes[1].ErrorCode)
	assert.Equal(t, int64(2), report.ErrorCodes[1].Count)

	assert.Equal(t, 0, report.ErrorCodes[2].StatusCode)
	assert.Equal(t, "stream_timeout", report.ErrorCodes[2].ErrorCode)
	assert.Equal(t, int64(1), report.ErrorCodes[2].Count)

	// Summary batch query
	summaries := store.QueryChannelsSummary(context.Background(), []int{7, 99}, Window1h, common.RoleAdminUser)
	require.Contains(t, summaries, 7)
	require.Contains(t, summaries, 99)
	assert.Equal(t, StatusUnhealthy, summaries[7].Status)
	assert.Equal(t, "rate_limit_exceeded", summaries[7].TopErrorCode)
	assert.Equal(t, http.StatusTooManyRequests, summaries[7].TopStatusCode)
	assert.Equal(t, int64(3), summaries[7].TopErrorCount)
	assert.Equal(t, 1, summaries[7].UnhealthyModels)
	assert.Equal(t, 1, summaries[7].DegradedModels)
	assert.Greater(t, summaries[7].AvgLatencyMs, int64(0))
	assert.Len(t, summaries[7].Timeline, ResolveWindow(Window1h).TimelineBuckets)
	assert.Equal(t, StatusIdle, summaries[99].Status)
}

func TestStoreHistoricalBackfillBeforeProcessStart(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.Channel{}))

	oldDB, oldLogDB := model.DB, model.LOG_DB
	oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
	model.DB, model.LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		model.DB, model.LOG_DB = oldDB, oldLogDB
		common.SetDatabaseTypes(oldMainType, oldLogType)
	})

	processStart := time.Date(2026, 12, 26, 11, 30, 0, 0, time.UTC)
	queryNow := processStart.Add(30 * time.Minute)
	currentTime := processStart
	store := NewStore(func() time.Time { return currentTime })

	// Historical logs before process start
	require.NoError(t, db.Create(&model.Log{
		UserId:    1,
		ChannelId: 12,
		Type:      model.LogTypeConsume,
		ModelName: "claude-sonnet-4-5",
		UseTime:   2,
		CreatedAt: processStart.Add(-20 * time.Minute).Unix(),
		RequestId: "hist-ok-1",
	}).Error)
	require.NoError(t, db.Create(&model.Log{
		UserId:    1,
		ChannelId: 12,
		Type:      model.LogTypeError,
		ModelName: "claude-sonnet-4-5",
		Content:   "status_code=502 bad gateway",
		Other:     `{"status_code":502,"error_code":"bad_gateway","error_type":"upstream_error"}`,
		CreatedAt: processStart.Add(-15 * time.Minute).Unix(),
		RequestId: "hist-err-1",
	}).Error)
	// Client 400 error in history should be ignored
	require.NoError(t, db.Create(&model.Log{
		UserId:    1,
		ChannelId: 12,
		Type:      model.LogTypeError,
		ModelName: "claude-sonnet-4-5",
		Content:   "invalid request",
		Other:     `{"status_code":400,"error_code":"invalid_request_error","error_type":"invalid_request_error"}`,
		CreatedAt: processStart.Add(-10 * time.Minute).Unix(),
		RequestId: "hist-client-400",
	}).Error)
	// Post-start log in DB must NOT be double-counted against in-memory store
	require.NoError(t, db.Create(&model.Log{
		UserId:    1,
		ChannelId: 12,
		Type:      model.LogTypeConsume,
		ModelName: "claude-sonnet-4-5",
		UseTime:   1,
		CreatedAt: processStart.Add(5 * time.Minute).Unix(),
		RequestId: "post-start-db-row",
	}).Error)

	// In-memory live sample after process start
	currentTime = queryNow
	store.Record(AttemptSample{
		ChannelId: 12,
		Model:     "claude-sonnet-4-5",
		Success:   true,
		LatencyMs: 400,
		Timestamp: processStart.Add(5 * time.Minute).Unix(),
	})

	ch := &model.Channel{
		Id:     12,
		Name:   "anthropic-main",
		Status: common.ChannelStatusEnabled,
		Models: "claude-sonnet-4-5",
	}

	report := store.QueryChannelHealth(context.Background(), ch, Window1h, common.RoleAdminUser)
	assert.True(t, report.HasHistoricalBackfill)
	// 1 historical ok + 1 historical 502 + 1 live ok = 3 total (no double-count, client 400 ignored)
	assert.Equal(t, int64(3), report.TotalRequests)
	assert.Equal(t, int64(2), report.SuccessCount)
	assert.Equal(t, int64(1), report.ErrorCount)
	require.Len(t, report.ErrorCodes, 1)
	assert.Equal(t, 502, report.ErrorCodes[0].StatusCode)
	assert.Equal(t, "bad_gateway", report.ErrorCodes[0].ErrorCode)
}

func TestStoreTodayWindowRespectsTimezoneAndMidnightBoundary(t *testing.T) {
	shanghai := time.FixedZone("UTC+8", 8*3600)
	now := time.Date(2026, 12, 26, 9, 30, 0, 0, shanghai)
	store := NewStore(func() time.Time { return now })

	oldLogDB := model.LOG_DB
	model.LOG_DB = nil
	t.Cleanup(func() { model.LOG_DB = oldLogDB })

	ch := &model.Channel{
		Id:     21,
		Name:   "shanghai-channel",
		Status: common.ChannelStatusEnabled,
		Models: "gpt-4o-mini",
	}

	// Yesterday 23:55 UTC+8: inside 24h window, MUST be excluded from "today".
	store.Record(AttemptSample{
		ChannelId:  21,
		Model:      "gpt-4o-mini",
		Success:    false,
		StatusCode: http.StatusBadGateway,
		ErrorCode:  "bad_gateway",
		Timestamp:  time.Date(2026, 12, 25, 23, 55, 0, 0, shanghai).Unix(),
	})
	// Today 00:05 UTC+8: MUST be included in "today".
	store.Record(AttemptSample{
		ChannelId: 21,
		Model:     "gpt-4o-mini",
		Success:   true,
		LatencyMs: 250,
		Timestamp: time.Date(2026, 12, 26, 0, 5, 0, 0, shanghai).Unix(),
	})

	todayReport := store.QueryChannelHealthInLocation(context.Background(), ch, WindowToday, common.RoleAdminUser, shanghai)
	assert.Equal(t, WindowToday, todayReport.Window)
	assert.Equal(t, time.Date(2026, 12, 26, 0, 0, 0, 0, shanghai).Unix(), todayReport.WindowStart)
	assert.Equal(t, int64(1), todayReport.TotalRequests)
	assert.Equal(t, int64(1), todayReport.SuccessCount)
	assert.Equal(t, int64(0), todayReport.ErrorCount)

	rolling24h := store.QueryChannelHealthInLocation(context.Background(), ch, Window24h, common.RoleAdminUser, shanghai)
	assert.Equal(t, int64(2), rolling24h.TotalRequests)

	// Exact midnight must clamp windowSeconds to >= 60 so rates stay finite.
	midnight := time.Date(2026, 12, 26, 0, 0, 0, 0, shanghai)
	startTs, endTs, windowSec := WindowBounds(ResolveWindow(WindowToday), midnight)
	assert.Equal(t, midnight.Unix(), startTs)
	assert.Equal(t, midnight.Unix(), endTs)
	assert.Equal(t, int64(60), windowSec)
}

func TestStoreHistoricalBackfillBatchesManyChannelsAndCachesImmutably(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.Channel{}))

	var queryCount int
	require.NoError(t, db.Callback().Query().Before("gorm:query").Register("test_count_queries", func(_ *gorm.DB) {
		queryCount++
	}))

	oldDB, oldLogDB := model.DB, model.LOG_DB
	oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
	model.DB, model.LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		model.DB, model.LOG_DB = oldDB, oldLogDB
		common.SetDatabaseTypes(oldMainType, oldLogType)
	})

	processStart := time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)
	now := processStart
	store := NewStore(func() time.Time { return now })
	now = processStart.Add(10 * time.Minute)

	// Seed 80 channels (> old 64-entry cache cliff) across last 24h plus 3-day-old 7d delta logs.
	const totalChannels = 80
	channelIDs := make([]int, 0, totalChannels)
	logs := make([]model.Log, 0, totalChannels*3)
	for chID := 1; chID <= totalChannels; chID++ {
		channelIDs = append(channelIDs, chID)
		logs = append(logs,
			model.Log{
				UserId:    1,
				ChannelId: chID,
				Type:      model.LogTypeConsume,
				ModelName: "gpt-4o",
				UseTime:   2,
				CreatedAt: processStart.Add(-30 * time.Minute).Unix(),
				RequestId: "ok-recent",
			},
			model.Log{
				UserId:    1,
				ChannelId: chID,
				Type:      model.LogTypeConsume,
				ModelName: "gpt-4o",
				UseTime:   4,
				CreatedAt: processStart.Add(-12 * time.Hour).Unix(),
				RequestId: "ok-12h",
			},
			model.Log{
				UserId:    1,
				ChannelId: chID,
				Type:      model.LogTypeError,
				ModelName: "gpt-4o",
				Content:   "status_code=503 upstream overloaded",
				Other:     `{"status_code":503,"error_code":"overloaded_error","error_type":"server_error"}`,
				CreatedAt: processStart.Add(-20 * time.Minute).Unix(),
				RequestId: "err-recent",
			},
			model.Log{
				UserId:    1,
				ChannelId: chID,
				Type:      model.LogTypeConsume,
				ModelName: "gpt-4o",
				UseTime:   3,
				CreatedAt: processStart.Add(-72 * time.Hour).Unix(),
				RequestId: "ok-3d",
			},
		)
	}
	require.NoError(t, db.CreateInBatches(&logs, 100).Error)

	// 1. Cold-start 24h summary across 80 channels must execute only a tiny fixed batch of queries, NOT 80+ N+1 queries.
	queryCount = 0
	summaries24h := store.QueryChannelsSummary(context.Background(), channelIDs, Window24h, common.RoleRootUser)
	coldQueries24h := queryCount
	assert.LessOrEqual(t, coldQueries24h, 4, "24h batch backfill across 80 channels should use <= 4 SQL queries")
	require.Len(t, summaries24h, totalChannels)
	for _, chID := range channelIDs {
		assert.Equal(t, int64(3), summaries24h[chID].TotalRequests)
		assert.Equal(t, int64(2), summaries24h[chID].SuccessCount)
		assert.Equal(t, int64(1), summaries24h[chID].ErrorCount)
		assert.Equal(t, "overloaded_error", summaries24h[chID].TopErrorCode)
	}

	// 2. Repeated polls, time advance within covered range, channel detail, and narrower windows must perform ZERO SQL queries!
	queryCount = 0
	now = now.Add(2 * time.Minute)
	_ = store.QueryChannelsSummary(context.Background(), channelIDs, Window24h, common.RoleRootUser)
	_ = store.QueryChannelsSummary(context.Background(), channelIDs, Window6h, common.RoleRootUser)
	_ = store.QueryChannelsSummary(context.Background(), channelIDs, Window1h, common.RoleRootUser)
	detail := store.QueryChannelHealth(context.Background(), &model.Channel{
		Id:     80,
		Name:   "ch-80",
		Status: common.ChannelStatusEnabled,
		Models: "gpt-4o",
	}, Window24h, common.RoleRootUser)
	assert.Equal(t, 0, queryCount, "subsequent polls and detail views within covered range must not hit LOG_DB")
	assert.True(t, detail.HasHistoricalBackfill)
	assert.Equal(t, int64(3), detail.TotalRequests)
	assert.Equal(t, int64(3000), detail.AvgLatencyMs) // (2s + 4s) / 2 = 3000ms

	// 3. Expanding to 7d fetches ONLY the [7d..24h] delta without double-counting the already-loaded 24h slice.
	queryCount = 0
	summaries7d := store.QueryChannelsSummary(context.Background(), channelIDs, Window7d, common.RoleRootUser)
	assert.LessOrEqual(t, queryCount, 3, "7d delta backfill should only scan the uncovered older slice")
	assert.Equal(t, int64(4), summaries7d[1].TotalRequests)
	assert.Equal(t, int64(3), summaries7d[1].SuccessCount)
	assert.Equal(t, int64(1), summaries7d[1].ErrorCount)

	// 4. Subsequent 7d query hits memory with ZERO SQL queries.
	queryCount = 0
	summaries7dCached := store.QueryChannelsSummary(context.Background(), channelIDs, Window7d, common.RoleRootUser)
	assert.Equal(t, 0, queryCount)
	assert.Equal(t, int64(4), summaries7dCached[80].TotalRequests)
}

func TestStoreHistoricalBackfillSingleflightDeduplicatesConcurrentCallers(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.Channel{}))

	var queryCount atomic.Int64
	require.NoError(t, db.Callback().Query().Before("gorm:query").Register("test_count_concurrent_queries", func(_ *gorm.DB) {
		queryCount.Add(1)
	}))

	oldDB, oldLogDB := model.DB, model.LOG_DB
	oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
	model.DB, model.LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		model.DB, model.LOG_DB = oldDB, oldLogDB
		common.SetDatabaseTypes(oldMainType, oldLogType)
	})

	processStart := time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)
	now := processStart
	store := NewStore(func() time.Time { return now })
	now = processStart.Add(5 * time.Minute)

	require.NoError(t, db.Create(&model.Log{
		UserId:    1,
		ChannelId: 5,
		Type:      model.LogTypeConsume,
		ModelName: "claude-sonnet-4-5",
		UseTime:   2,
		CreatedAt: processStart.Add(-15 * time.Minute).Unix(),
		RequestId: "sf-ok-1",
	}).Error)

	var wg sync.WaitGroup
	const workers = 12
	results := make([]int64, workers)
	for i := range workers {
		wg.Go(func() {
			s := store.QueryChannelsSummary(context.Background(), []int{5}, Window1h, common.RoleAdminUser)
			results[i] = s[5].TotalRequests
		})
	}
	wg.Wait()

	for i := range workers {
		assert.Equal(t, int64(1), results[i])
	}
	assert.LessOrEqual(t, queryCount.Load(), int64(3), "12 concurrent cold-start callers must share a single backfill pass")
}

func TestHistoricalSQLBuildersAndKeysetPagination(t *testing.T) {
	mysqlSel, mysqlGrp := buildHistoricalConsumeSelectAndGroup(common.DatabaseTypeMySQL, minuteBucketSeconds)
	assert.Contains(t, mysqlSel, "CAST((created_at DIV 60) * 60 AS SIGNED)")
	assert.Contains(t, mysqlSel, "AS SIGNED) AS sum_use_time")
	assert.Equal(t, "channel_id, model_name, bucket_ts", mysqlGrp)
	assert.Equal(t, "`type`", quoteLogColumn(common.DatabaseTypeMySQL, "type"))

	sqliteSel, sqliteGrp := buildHistoricalConsumeSelectAndGroup(common.DatabaseTypeSQLite, fiveMinuteBucketSeconds)
	assert.Contains(t, sqliteSel, "CAST(created_at AS INTEGER) % 300")
	assert.Contains(t, sqliteSel, "AS INTEGER) AS sum_use_time")
	assert.Equal(t, "channel_id, model_name, bucket_ts", sqliteGrp)
	assert.Equal(t, "`other`", quoteLogColumn(common.DatabaseTypeSQLite, "other"))

	pgSel, pgGrp := buildHistoricalConsumeSelectAndGroup(common.DatabaseTypePostgreSQL, hourBucketSeconds)
	assert.Contains(t, pgSel, "(created_at - MOD(created_at, 3600))::bigint")
	assert.Equal(t, "channel_id, model_name, (created_at - MOD(created_at, 3600))", pgGrp)
	assert.Equal(t, `"type"`, quoteLogColumn(common.DatabaseTypePostgreSQL, "type"))

	chSel, chGrp := buildHistoricalConsumeSelectAndGroup(common.DatabaseTypeClickHouse, minuteBucketSeconds)
	assert.Contains(t, chSel, "toInt64(intDiv(created_at, 60) * 60)")
	assert.Equal(t, "channel_id, model_name, bucket_ts", chGrp)

	// Verify keyset pagination across > historicalErrorLogPageSize (2000) error rows
	// sharing identical timestamps never drops or duplicates records.
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.AutoMigrate(&model.Log{}))

	oldLogDB := model.LOG_DB
	oldLogType := common.LogDatabaseType()
	model.LOG_DB = db
	common.SetLogDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		model.LOG_DB = oldLogDB
		common.SetLogDatabaseType(oldLogType)
	})

	processStart := time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)
	sameTs := processStart.Add(-10 * time.Minute).Unix()
	const totalErrorLogs = 2450
	batch := make([]model.Log, totalErrorLogs)
	for i := range totalErrorLogs {
		batch[i] = model.Log{
			UserId:    1,
			ChannelId: 3,
			Type:      model.LogTypeError,
			ModelName: "gpt-4o",
			Content:   "status_code=503 overloaded",
			Other:     `{"status_code":503,"error_code":"overloaded_error","error_type":"server_error"}`,
			CreatedAt: sameTs - int64(i%3),
			RequestId: "err-page",
		}
	}
	require.NoError(t, db.CreateInBatches(&batch, 250).Error)

	now := processStart
	store := NewStore(func() time.Time { return now })
	now = processStart.Add(5 * time.Minute)

	report := store.QueryChannelHealth(context.Background(), &model.Channel{
		Id:     3,
		Name:   "paged-errors",
		Status: common.ChannelStatusEnabled,
		Models: "gpt-4o",
	}, Window1h, common.RoleRootUser)
	assert.True(t, report.HasHistoricalBackfill)
	assert.Equal(t, int64(totalErrorLogs), report.TotalRequests)
	assert.Equal(t, int64(totalErrorLogs), report.ErrorCount)
}

func TestQueryChannelsPublicMetricsNeverQueriesDBAndIncludesLoadedHistory(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.AutoMigrate(&model.Log{}))

	oldLogDB := model.LOG_DB
	oldLogType := common.LogDatabaseType()
	model.LOG_DB = db
	common.SetLogDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		model.LOG_DB = oldLogDB
		common.SetLogDatabaseType(oldLogType)
	})

	processStart := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
	require.NoError(t, db.Create(&model.Log{
		UserId:    1,
		ChannelId: 42,
		Type:      model.LogTypeConsume,
		ModelName: "gpt-4o",
		UseTime:   3,
		CreatedAt: processStart.Add(-48 * time.Hour).Unix(),
		RequestId: "pub-hist-ok",
	}).Error)

	now := processStart
	store := NewStore(func() time.Time { return now })
	now = processStart.Add(10 * time.Minute)

	// Record 2 live attempts (1 ok, 1 error)
	store.Record(AttemptSample{
		ChannelId: 42,
		Model:     "gpt-4o",
		Success:   true,
		LatencyMs: 200,
		Timestamp: processStart.Add(2 * time.Minute).Unix(),
	})
	store.Record(AttemptSample{
		ChannelId: 42,
		Model:     "gpt-4o",
		Success:   false,
		LatencyMs: 400,
		Timestamp: processStart.Add(3 * time.Minute).Unix(),
	})

	// 1. Public metrics query MUST NOT trigger historical DB backfill for 7d.
	beforeMetrics := store.QueryChannelsPublicMetrics([]int{42}, ResolveWindow(Window7d), now)
	require.Contains(t, beforeMetrics, 42)
	assert.Equal(t, int64(2), beforeMetrics[42].TotalRequests)
	assert.Equal(t, int64(1), beforeMetrics[42].SuccessCount)
	assert.Equal(t, int64(600), beforeMetrics[42].TotalLatencyMs)
	assert.Equal(t, int64(2), beforeMetrics[42].LatencyCount)
	store.mu.RLock()
	assert.Equal(t, store.processStartedAt, store.histCoveredFrom, "public metrics must never trigger DB historical backfill")
	store.mu.RUnlock()

	// 2. Once background/admin backfill populates history, public metrics includes both live + historical counts.
	store.ensureHistoricalLoaded(context.Background(), processStart.Add(-72*time.Hour).Unix())
	afterMetrics := store.QueryChannelsPublicMetrics([]int{42}, ResolveWindow(Window7d), now)
	require.Contains(t, afterMetrics, 42)
	assert.Equal(t, int64(3), afterMetrics[42].TotalRequests)
	assert.Equal(t, int64(2), afterMetrics[42].SuccessCount)
}
