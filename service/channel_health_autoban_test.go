package service

import (
	"context"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	channelhealth "github.com/QuantumNous/new-api/pkg/channel_health"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupHealthAutoBanTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.Option{}, &model.User{}, &model.SystemTask{}))
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)

	oldDB := model.DB
	oldLogDB := model.LOG_DB
	oldMemCache := common.MemoryCacheEnabled
	oldMaster := common.IsMasterNode
	model.DB = db
	model.LOG_DB = nil
	common.IsMasterNode = true
	t.Cleanup(func() {
		model.DB = oldDB
		model.LOG_DB = oldLogDB
		common.MemoryCacheEnabled = oldMemCache
		common.IsMasterNode = oldMaster
		_ = sqlDB.Close()
	})
	return db
}

func seedHealthChannel(t *testing.T, id int, name, models string, autoBan int) *model.Channel {
	t.Helper()
	ch := &model.Channel{
		Id:      id,
		Type:    1,
		Name:    name,
		Key:     "sk-test",
		Status:  common.ChannelStatusEnabled,
		Models:  models,
		Group:   "default",
		AutoBan: &autoBan,
	}
	require.NoError(t, model.DB.Create(ch).Error)
	require.NoError(t, ch.AddAbilities(nil))
	return ch
}

func TestChannelHealthAutoBanModelRoutingAndCooldownRecovery(t *testing.T) {
	setupHealthAutoBanTestDB(t)
	seedHealthChannel(t, 11, "openai-primary", "gpt-4o,gpt-4o-mini", 1)

	now := time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC)
	store := channelhealth.NewStore(func() time.Time { return now })

	// gpt-4o-mini: 3 successes, 7 errors -> 30% (< 50%)
	for i := range 3 {
		store.Record(channelhealth.AttemptSample{
			ChannelId: 11,
			Model:     "gpt-4o-mini",
			Success:   true,
			Timestamp: now.Add(-time.Duration(10-i) * time.Minute).Unix(),
		})
	}
	for i := range 7 {
		store.Record(channelhealth.AttemptSample{
			ChannelId:  11,
			Model:      "gpt-4o-mini",
			Success:    false,
			StatusCode: 503,
			ErrorCode:  "overloaded_error",
			Timestamp:  now.Add(-time.Duration(7-i) * time.Minute).Unix(),
		})
	}
	// gpt-4o: 10 successes -> 100%
	for i := range 10 {
		store.Record(channelhealth.AttemptSample{
			ChannelId: 11,
			Model:     "gpt-4o",
			Success:   true,
			Timestamp: now.Add(-time.Duration(10-i) * time.Minute).Unix(),
		})
	}

	cfg := operation_setting.DefaultChannelHealthAutoBanSetting()
	cfg.Window = "15m"
	cfg.ModelAutoBanEnabled = true
	cfg.ModelMinRequests = 10
	cfg.ModelMinErrors = 5
	cfg.ModelSuccessRateThreshold = 50
	cfg.ModelCooldownMinutes = 30

	// 1. Dry-run matches gpt-4o-mini without modifying DB.
	dryResult := EvaluateChannelHealthAutoBan(context.Background(), store, cfg, 11, "", true, false, common.RoleRootUser)
	require.Len(t, dryResult.BannedModels, 1)
	assert.Equal(t, "gpt-4o-mini", dryResult.BannedModels[0].ModelName)
	assert.False(t, dryResult.BannedModels[0].Applied)

	chBefore, err := model.GetChannelById(11, true)
	require.NoError(t, err)
	assert.False(t, chBefore.IsModelDisabled("gpt-4o-mini"))

	// 2. Real enforcement disables gpt-4o-mini only, leaving gpt-4o routable in both uncached and cached modes.
	common.MemoryCacheEnabled = true
	model.InitChannelCache()

	appliedResult := EvaluateChannelHealthAutoBan(context.Background(), store, cfg, 11, "", false, false, common.RoleRootUser)
	require.Len(t, appliedResult.BannedModels, 1)
	assert.True(t, appliedResult.BannedModels[0].Applied)
	assert.Equal(t, now.Add(30*time.Minute).Unix(), appliedResult.BannedModels[0].AutoEnableAt)

	chAfter, err := model.GetChannelById(11, true)
	require.NoError(t, err)
	assert.Equal(t, common.ChannelStatusEnabled, chAfter.Status)
	assert.True(t, chAfter.IsModelDisabled("gpt-4o-mini"))
	assert.False(t, chAfter.IsModelDisabled("gpt-4o"))

	// Cached routing excludes gpt-4o-mini but keeps gpt-4o.
	routedMiniCached, err := model.GetRandomSatisfiedChannel("default", "gpt-4o-mini", 0, nil)
	require.NoError(t, err)
	assert.Nil(t, routedMiniCached)
	routed4oCached, err := model.GetRandomSatisfiedChannel("default", "gpt-4o", 0, nil)
	require.NoError(t, err)
	require.NotNil(t, routed4oCached)
	assert.Equal(t, 11, routed4oCached.Id)

	// Uncached DB abilities table also reflects gpt-4o-mini disabled and gpt-4o enabled.
	var miniAbility, gpt4oAbility model.Ability
	require.NoError(t, model.DB.Where("channel_id = ? AND model = ?", 11, "gpt-4o-mini").First(&miniAbility).Error)
	require.NoError(t, model.DB.Where("channel_id = ? AND model = ?", 11, "gpt-4o").First(&gpt4oAbility).Error)
	assert.False(t, miniAbility.Enabled)
	assert.True(t, gpt4oAbility.Enabled)

	// 3. Cooldown auto-recovery before deadline does nothing; after deadline restores model + resets baseline.
	restoredModels, restoredChannels := RunChannelHealthAutoRecoveryOnce(now.Add(15 * time.Minute).Unix())
	assert.Equal(t, 0, restoredModels)
	assert.Equal(t, 0, restoredChannels)

	restoredModels, restoredChannels = RunChannelHealthAutoRecoveryOnce(now.Add(31 * time.Minute).Unix())
	assert.Equal(t, 1, restoredModels)
	assert.Equal(t, 0, restoredChannels)

	chRestored, err := model.GetChannelById(11, true)
	require.NoError(t, err)
	assert.False(t, chRestored.IsModelDisabled("gpt-4o-mini"))
	require.NoError(t, model.DB.Where("channel_id = ? AND model = ?", 11, "gpt-4o-mini").First(&miniAbility).Error)
	assert.True(t, miniAbility.Enabled)
	routedRestored, err := model.GetRandomSatisfiedChannel("default", "gpt-4o-mini", 0, nil)
	require.NoError(t, err)
	require.NotNil(t, routedRestored)
	assert.Equal(t, 11, routedRestored.Id)

	// Re-evaluating with a 24h window must NOT immediately re-ban gpt-4o-mini from pre-restore errors.
	cfg.Window = "24h"
	reEval := EvaluateChannelHealthAutoBan(context.Background(), store, cfg, 11, "", false, false, common.RoleRootUser)
	assert.Empty(t, reEval.BannedModels)
}

func TestChannelHealthAutoBanChannelAndRespectAutoBanFlag(t *testing.T) {
	setupHealthAutoBanTestDB(t)
	seedHealthChannel(t, 21, "channel-autoban-on", "m1,m2", 1)
	seedHealthChannel(t, 22, "channel-autoban-off", "m1,m2", 0)

	now := time.Date(2026, 12, 26, 11, 0, 0, 0, time.UTC)
	store := channelhealth.NewStore(func() time.Time { return now })

	for _, chID := range []int{21, 22} {
		for i := range 2 {
			store.Record(channelhealth.AttemptSample{
				ChannelId: chID,
				Model:     "m1",
				Success:   true,
				Timestamp: now.Add(-time.Duration(8-i) * time.Minute).Unix(),
			})
		}
		for i := range 8 {
			store.Record(channelhealth.AttemptSample{
				ChannelId:  chID,
				Model:      "m1",
				Success:    false,
				StatusCode: 500,
				ErrorCode:  "internal_error",
				Timestamp:  now.Add(-time.Duration(8-i) * time.Minute).Unix(),
			})
		}
	}

	cfg := operation_setting.DefaultChannelHealthAutoBanSetting()
	cfg.Window = "15m"
	cfg.ChannelAutoBanEnabled = true
	cfg.ChannelMinRequests = 10
	cfg.ChannelMinErrors = 5
	cfg.ChannelSuccessRateThreshold = 40
	cfg.ChannelCooldownMinutes = 20
	cfg.RespectChannelAutoBan = true

	// Channel 22 has AutoBan=0 -> skipped when RespectChannelAutoBan is true.
	resOff := EvaluateChannelHealthAutoBan(context.Background(), store, cfg, 22, "", false, false, common.RoleRootUser)
	assert.Empty(t, resOff.BannedChannels)

	// Channel 21 has AutoBan=1 -> auto-disabled with cooldown timestamp.
	resOn := EvaluateChannelHealthAutoBan(context.Background(), store, cfg, 21, "", false, false, common.RoleRootUser)
	require.Len(t, resOn.BannedChannels, 1)
	assert.True(t, resOn.BannedChannels[0].Applied)

	ch21, err := model.GetChannelById(21, true)
	require.NoError(t, err)
	assert.Equal(t, common.ChannelStatusAutoDisabled, ch21.Status)
	assert.Equal(t, now.Add(20*time.Minute).Unix(), ch21.GetHealthAutoEnableAt())

	// Cooldown auto-recovery re-enables channel 21.
	_, restoredChannels := RunChannelHealthAutoRecoveryOnce(now.Add(21 * time.Minute).Unix())
	assert.Equal(t, 1, restoredChannels)

	ch21After, err := model.GetChannelById(21, true)
	require.NoError(t, err)
	assert.Equal(t, common.ChannelStatusEnabled, ch21After.Status)
	assert.Equal(t, int64(0), ch21After.GetHealthAutoEnableAt())
}

func TestChannelHealthAutoBanWhenAllModelsBanned(t *testing.T) {
	setupHealthAutoBanTestDB(t)
	seedHealthChannel(t, 31, "single-model-channel", "only-model", 1)

	now := time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)
	store := channelhealth.NewStore(func() time.Time { return now })

	for i := range 6 {
		store.Record(channelhealth.AttemptSample{
			ChannelId:  31,
			Model:      "only-model",
			Success:    false,
			StatusCode: 503,
			ErrorCode:  "overloaded_error",
			Timestamp:  now.Add(-time.Duration(6-i) * time.Minute).Unix(),
		})
	}

	cfg := operation_setting.DefaultChannelHealthAutoBanSetting()
	cfg.Window = "15m"
	cfg.ModelAutoBanEnabled = true
	cfg.ModelMinRequests = 5
	cfg.ModelMinErrors = 5
	cfg.ModelSuccessRateThreshold = 50
	cfg.ChannelAutoBanEnabled = true
	cfg.ChannelMinRequests = 100 // too high for rate trigger alone
	cfg.DisableChannelWhenAllModelsBanned = true

	res := EvaluateChannelHealthAutoBan(context.Background(), store, cfg, 31, "", false, false, common.RoleRootUser)
	require.Len(t, res.BannedModels, 1)
	require.Len(t, res.BannedChannels, 1)
	assert.True(t, res.BannedChannels[0].Applied)

	ch31, err := model.GetChannelById(31, true)
	require.NoError(t, err)
	assert.Equal(t, common.ChannelStatusAutoDisabled, ch31.Status)
	assert.True(t, ch31.IsModelDisabled("only-model"))
}
