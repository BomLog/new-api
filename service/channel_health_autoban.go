package service

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	channelhealth "github.com/QuantumNous/new-api/pkg/channel_health"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/bytedance/gopkg/util/gopool"
)

const (
	maxChannelHealthBanEvents         = 50
	channelHealthRecoveryPollInterval = 30 * time.Second
)

// ChannelHealthBanEvent records an automatic or manual ban/restore action
// triggered from Channel Health.
type ChannelHealthBanEvent struct {
	Timestamp     int64   `json:"timestamp"`
	Action        string  `json:"action"` // model_auto_banned | channel_auto_banned | model_auto_restored | channel_auto_restored | model_manual_banned | model_manual_restored | channel_manual_banned | channel_manual_restored
	ChannelId     int     `json:"channel_id"`
	ChannelName   string  `json:"channel_name"`
	ModelName     string  `json:"model_name,omitempty"`
	Reason        string  `json:"reason,omitempty"`
	TotalRequests int64   `json:"total_requests,omitempty"`
	ErrorCount    int64   `json:"error_count,omitempty"`
	SuccessRate   float64 `json:"success_rate,omitempty"`
	AutoEnableAt  int64   `json:"auto_enable_at,omitempty"`
}

// ChannelHealthAutoBanHit describes one model or channel matched (and acted
// upon when dry_run is false) during an auto-ban evaluation pass.
type ChannelHealthAutoBanHit struct {
	Scope         string  `json:"scope"` // "model" | "channel"
	ChannelId     int     `json:"channel_id"`
	ChannelName   string  `json:"channel_name"`
	ModelName     string  `json:"model_name,omitempty"`
	TotalRequests int64   `json:"total_requests"`
	SuccessCount  int64   `json:"success_count"`
	ErrorCount    int64   `json:"error_count"`
	SuccessRate   float64 `json:"success_rate"`
	Reason        string  `json:"reason"`
	Applied       bool    `json:"applied"`
	AutoEnableAt  int64   `json:"auto_enable_at,omitempty"`
}

type ChannelHealthAutoBanEvaluationResult struct {
	DryRun          bool                      `json:"dry_run"`
	Window          string                    `json:"window"`
	EvaluatedAt     int64                     `json:"evaluated_at"`
	CheckedChannels int                       `json:"checked_channels"`
	BannedModels    []ChannelHealthAutoBanHit `json:"banned_models"`
	BannedChannels  []ChannelHealthAutoBanHit `json:"banned_channels"`
}

var (
	channelHealthEvalInflight sync.Map // map[int]struct{}
	channelHealthEventsMu     sync.RWMutex
	channelHealthEvents       []ChannelHealthBanEvent
	channelHealthTaskOnce     sync.Once
)

func RecordChannelHealthBanEvent(ev ChannelHealthBanEvent) {
	if ev.Timestamp <= 0 {
		ev.Timestamp = time.Now().Unix()
	}
	channelHealthEventsMu.Lock()
	channelHealthEvents = append(channelHealthEvents, ev)
	if len(channelHealthEvents) > maxChannelHealthBanEvents {
		channelHealthEvents = channelHealthEvents[len(channelHealthEvents)-maxChannelHealthBanEvents:]
	}
	channelHealthEventsMu.Unlock()
}

func GetChannelHealthAutoBanEvents() []ChannelHealthBanEvent {
	channelHealthEventsMu.RLock()
	defer channelHealthEventsMu.RUnlock()
	if len(channelHealthEvents) == 0 {
		return []ChannelHealthBanEvent{}
	}
	out := make([]ChannelHealthBanEvent, len(channelHealthEvents))
	for i := range channelHealthEvents {
		out[i] = channelHealthEvents[len(channelHealthEvents)-1-i]
	}
	return out
}

// EvaluateChannelHealthAutoBanAsync runs non-blocking real-time auto-ban
// evaluation after a relay failure on (channelId, modelName).
func EvaluateChannelHealthAutoBanAsync(channelId int, modelName string) {
	if channelId <= 0 {
		return
	}
	cfg := operation_setting.GetChannelHealthAutoBanSetting()
	if !cfg.ModelAutoBanEnabled && !cfg.ChannelAutoBanEnabled {
		return
	}
	if _, loaded := channelHealthEvalInflight.LoadOrStore(channelId, struct{}{}); loaded {
		return
	}
	gopool.Go(func() {
		defer channelHealthEvalInflight.Delete(channelId)
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		EvaluateChannelHealthAutoBan(ctx, channelhealth.DefaultStore(), cfg, channelId, strings.TrimSpace(modelName), false, false, common.RoleRootUser)
	})
}

// EvaluateAllChannelsHealthAutoBan evaluates all currently enabled channels
// against cfg (supporting dry-run preview as well as immediate execution).
func EvaluateAllChannelsHealthAutoBan(ctx context.Context, cfg operation_setting.ChannelHealthAutoBanSetting, dryRun bool, role int) (ChannelHealthAutoBanEvaluationResult, error) {
	cfg = operation_setting.NormalizeChannelHealthAutoBanSetting(cfg)
	result := ChannelHealthAutoBanEvaluationResult{
		DryRun:         dryRun,
		Window:         cfg.Window,
		EvaluatedAt:    time.Now().Unix(),
		BannedModels:   []ChannelHealthAutoBanHit{},
		BannedChannels: []ChannelHealthAutoBanHit{},
	}
	if !cfg.ModelAutoBanEnabled && !cfg.ChannelAutoBanEnabled {
		return result, nil
	}

	channels, err := model.GetAllChannels(0, 0, true, false)
	if err != nil {
		return result, err
	}
	for _, ch := range channels {
		if ch == nil || ch.Id <= 0 || ch.Status != common.ChannelStatusEnabled {
			continue
		}
		result.CheckedChannels++
		single := evaluateLoadedChannelHealthAutoBan(ctx, channelhealth.DefaultStore(), cfg, ch, "", dryRun, true, role)
		result.BannedModels = append(result.BannedModels, single.BannedModels...)
		result.BannedChannels = append(result.BannedChannels, single.BannedChannels...)
	}
	return result, nil
}

// EvaluateChannelHealthAutoBan evaluates a single channel by ID.
func EvaluateChannelHealthAutoBan(
	ctx context.Context,
	store *channelhealth.Store,
	cfg operation_setting.ChannelHealthAutoBanSetting,
	channelId int,
	focusModel string,
	dryRun bool,
	includeHistorical bool,
	role int,
) ChannelHealthAutoBanEvaluationResult {
	cfg = operation_setting.NormalizeChannelHealthAutoBanSetting(cfg)
	result := ChannelHealthAutoBanEvaluationResult{
		DryRun:         dryRun,
		Window:         cfg.Window,
		EvaluatedAt:    time.Now().Unix(),
		BannedModels:   []ChannelHealthAutoBanHit{},
		BannedChannels: []ChannelHealthAutoBanHit{},
	}
	if channelId <= 0 || store == nil || (!cfg.ModelAutoBanEnabled && !cfg.ChannelAutoBanEnabled) {
		return result
	}
	channel, err := model.GetChannelById(channelId, true)
	if err != nil || channel == nil || channel.Status != common.ChannelStatusEnabled {
		return result
	}
	result.CheckedChannels = 1
	return evaluateLoadedChannelHealthAutoBan(ctx, store, cfg, channel, focusModel, dryRun, includeHistorical, role)
}

func evaluateLoadedChannelHealthAutoBan(
	ctx context.Context,
	store *channelhealth.Store,
	cfg operation_setting.ChannelHealthAutoBanSetting,
	channel *model.Channel,
	focusModel string,
	dryRun bool,
	includeHistorical bool,
	role int,
) ChannelHealthAutoBanEvaluationResult {
	result := ChannelHealthAutoBanEvaluationResult{
		DryRun:          dryRun,
		Window:          cfg.Window,
		EvaluatedAt:     time.Now().Unix(),
		CheckedChannels: 1,
		BannedModels:    []ChannelHealthAutoBanHit{},
		BannedChannels:  []ChannelHealthAutoBanHit{},
	}
	if channel == nil || channel.Status != common.ChannelStatusEnabled {
		return result
	}
	if cfg.RespectChannelAutoBan && !channel.GetAutoBan() {
		return result
	}

	snapshot := store.QueryEvaluationSnapshot(ctx, channel, cfg.Window, includeHistorical, role)
	result.EvaluatedAt = snapshot.EvaluatedAt
	now := snapshot.EvaluatedAt

	configuredModels := channel.GetModels()
	disabledModels := channel.GetDisabledModels()
	if disabledModels == nil {
		disabledModels = make(map[string]model.ChannelDisabledModelInfo)
	}

	// 1. Model-level auto-ban evaluation
	if cfg.ModelAutoBanEnabled && len(configuredModels) > 0 {
		candidates := configuredModels
		if focusModel != "" {
			if slices.Contains(configuredModels, focusModel) {
				candidates = []string{focusModel}
			} else {
				candidates = nil
			}
		}
		for _, modelName := range candidates {
			if _, alreadyDisabled := disabledModels[modelName]; alreadyDisabled {
				continue
			}
			metrics, ok := snapshot.Models[modelName]
			if !ok {
				continue
			}
			if !shouldTriggerHealthAutoBan(metrics, cfg.ModelMinRequests, cfg.ModelMinErrors, cfg.ModelSuccessRateThreshold) {
				continue
			}
			autoEnableAt := int64(0)
			if cfg.ModelCooldownMinutes > 0 {
				autoEnableAt = now + int64(cfg.ModelCooldownMinutes)*60
			}
			reason := fmt.Sprintf(
				"Health auto-ban: model %s success rate %.1f%% (%d/%d, %d errors) in %s < %.1f%%",
				modelName,
				metrics.SuccessRate*100,
				metrics.SuccessCount,
				metrics.TotalRequests,
				metrics.ErrorCount,
				cfg.Window,
				cfg.ModelSuccessRateThreshold,
			)
			hit := ChannelHealthAutoBanHit{
				Scope:         "model",
				ChannelId:     channel.Id,
				ChannelName:   channel.Name,
				ModelName:     modelName,
				TotalRequests: metrics.TotalRequests,
				SuccessCount:  metrics.SuccessCount,
				ErrorCount:    metrics.ErrorCount,
				SuccessRate:   metrics.SuccessRate,
				Reason:        reason,
				AutoEnableAt:  autoEnableAt,
			}
			if !dryRun {
				changed, err := model.DisableChannelModel(channel.Id, modelName, reason, model.ChannelModelBanSourceHealthAuto, autoEnableAt)
				if err != nil {
					common.SysError(common.LogText("channel health auto-ban model failed: channel_id=%d, model=%s, error=%v", channel.Id, modelName, err))
				} else if changed {
					hit.Applied = true
					common.SysLog(common.LogText("channel health auto-banned model %s on channel %q (#%d): %s", modelName, channel.Name, channel.Id, reason))
					RecordChannelHealthBanEvent(ChannelHealthBanEvent{
						Timestamp:     now,
						Action:        "model_auto_banned",
						ChannelId:     channel.Id,
						ChannelName:   channel.Name,
						ModelName:     modelName,
						Reason:        reason,
						TotalRequests: metrics.TotalRequests,
						ErrorCount:    metrics.ErrorCount,
						SuccessRate:   metrics.SuccessRate,
						AutoEnableAt:  autoEnableAt,
					})
					notifyChannelHealthModelAction(channel, modelName, true, reason)
				}
			}
			// Track locally so DisableChannelWhenAllModelsBanned can reflect newly banned models too (including dry-run).
			disabledModels[modelName] = model.ChannelDisabledModelInfo{
				Reason:       reason,
				DisabledAt:   now,
				AutoEnableAt: autoEnableAt,
				Source:       model.ChannelModelBanSourceHealthAuto,
			}
			result.BannedModels = append(result.BannedModels, hit)
		}
	}

	// 2. Channel-level auto-ban evaluation
	if cfg.ChannelAutoBanEnabled {
		reason := ""
		triggered := false
		if shouldTriggerHealthAutoBan(snapshot.Channel, cfg.ChannelMinRequests, cfg.ChannelMinErrors, cfg.ChannelSuccessRateThreshold) {
			triggered = true
			reason = fmt.Sprintf(
				"Health auto-ban: channel success rate %.1f%% (%d/%d, %d errors) in %s < %.1f%%",
				snapshot.Channel.SuccessRate*100,
				snapshot.Channel.SuccessCount,
				snapshot.Channel.TotalRequests,
				snapshot.Channel.ErrorCount,
				cfg.Window,
				cfg.ChannelSuccessRateThreshold,
			)
		} else if cfg.DisableChannelWhenAllModelsBanned && len(configuredModels) > 0 && allModelsDisabled(configuredModels, disabledModels) {
			triggered = true
			reason = fmt.Sprintf("Health auto-ban: all %d configured models are disabled", len(configuredModels))
		}

		if triggered {
			autoEnableAt := int64(0)
			if cfg.ChannelCooldownMinutes > 0 {
				autoEnableAt = now + int64(cfg.ChannelCooldownMinutes)*60
			}
			hit := ChannelHealthAutoBanHit{
				Scope:         "channel",
				ChannelId:     channel.Id,
				ChannelName:   channel.Name,
				TotalRequests: snapshot.Channel.TotalRequests,
				SuccessCount:  snapshot.Channel.SuccessCount,
				ErrorCount:    snapshot.Channel.ErrorCount,
				SuccessRate:   snapshot.Channel.SuccessRate,
				Reason:        reason,
				AutoEnableAt:  autoEnableAt,
			}
			if !dryRun {
				DisableChannel(types.ChannelError{
					ChannelId:   channel.Id,
					ChannelType: channel.Type,
					ChannelName: channel.Name,
					AutoBan:     true,
				}, reason)
				if autoEnableAt > 0 {
					if err := model.SetChannelHealthAutoEnableAt(channel.Id, autoEnableAt); err != nil {
						common.SysError(common.LogText("failed to store channel health auto-enable time: channel_id=%d, error=%v", channel.Id, err))
					}
				}
				hit.Applied = true
				RecordChannelHealthBanEvent(ChannelHealthBanEvent{
					Timestamp:     now,
					Action:        "channel_auto_banned",
					ChannelId:     channel.Id,
					ChannelName:   channel.Name,
					Reason:        reason,
					TotalRequests: snapshot.Channel.TotalRequests,
					ErrorCount:    snapshot.Channel.ErrorCount,
					SuccessRate:   snapshot.Channel.SuccessRate,
					AutoEnableAt:  autoEnableAt,
				})
			}
			result.BannedChannels = append(result.BannedChannels, hit)
		}
	}

	return result
}

func shouldTriggerHealthAutoBan(metrics channelhealth.EvaluationMetrics, minRequests, minErrors int, successRateThresholdPct float64) bool {
	if metrics.TotalRequests < int64(minRequests) || metrics.ErrorCount < int64(minErrors) {
		return false
	}
	return metrics.SuccessRate*100.0 < successRateThresholdPct
}

func allModelsDisabled(configured []string, disabled map[string]model.ChannelDisabledModelInfo) bool {
	if len(configured) == 0 {
		return false
	}
	for _, m := range configured {
		if _, ok := disabled[m]; !ok {
			return false
		}
	}
	return true
}

func notifyChannelHealthModelAction(channel *model.Channel, modelName string, disabled bool, reason string) {
	if channel == nil {
		return
	}
	notifyType := fmt.Sprintf("%s_%d_model_%s_%t", dto.NotifyTypeChannelUpdate, channel.Id, modelName, disabled)
	NotifyChannelWatchers(notifyType, func(lang string) (string, string) {
		if disabled {
			return fmt.Sprintf("Model %s on channel %s (#%d) auto-disabled", modelName, channel.Name, channel.Id), reason
		}
		return fmt.Sprintf("Model %s on channel %s (#%d) restored", modelName, channel.Name, channel.Id), reason
	})
}

// RunChannelHealthAutoRecoveryOnce restores any health-banned models or
// auto-disabled channels whose cooldown deadline has passed.
func RunChannelHealthAutoRecoveryOnce(now int64) (restoredModels int, restoredChannels int) {
	if now <= 0 {
		now = time.Now().Unix()
	}
	channels, err := model.GetAllChannels(0, 0, true, false)
	if err != nil {
		common.SysError(common.LogText("channel health auto-recovery failed to list channels: %v", err))
		return 0, 0
	}

	for _, ch := range channels {
		if ch == nil || ch.Id <= 0 {
			continue
		}
		// 1. Recover expired disabled models
		if disabledModels := ch.GetDisabledModels(); len(disabledModels) > 0 {
			for modelName, info := range disabledModels {
				if info.AutoEnableAt <= 0 || now < info.AutoEnableAt {
					continue
				}
				changed, err := model.EnableChannelModelAt(ch.Id, modelName, now)
				if err != nil {
					common.SysError(common.LogText("channel health auto-recovery failed for model %s on channel #%d: %v", modelName, ch.Id, err))
					continue
				}
				if changed {
					restoredModels++
					common.SysLog(common.LogText("channel health auto-restored model %s on channel %q (#%d) after cooldown", modelName, ch.Name, ch.Id))
					RecordChannelHealthBanEvent(ChannelHealthBanEvent{
						Timestamp:   now,
						Action:      "model_auto_restored",
						ChannelId:   ch.Id,
						ChannelName: ch.Name,
						ModelName:   modelName,
						Reason:      "Cooldown expired",
					})
					notifyChannelHealthModelAction(ch, modelName, false, "Cooldown expired")
				}
			}
		}

		// 2. Recover expired auto-disabled channel
		if ch.Status == common.ChannelStatusAutoDisabled {
			autoEnableAt := ch.GetHealthAutoEnableAt()
			if autoEnableAt > 0 && now >= autoEnableAt {
				if err := model.MarkChannelHealthRestoredAt(ch.Id, now); err != nil {
					common.SysError(common.LogText("failed to mark channel #%d health restored: %v", ch.Id, err))
				}
				EnableChannel(ch.Id, "", ch.Name)
				model.InitChannelCache()
				restoredChannels++
				common.SysLog(common.LogText("channel health auto-restored channel %q (#%d) after cooldown", ch.Name, ch.Id))
				RecordChannelHealthBanEvent(ChannelHealthBanEvent{
					Timestamp:   now,
					Action:      "channel_auto_restored",
					ChannelId:   ch.Id,
					ChannelName: ch.Name,
					Reason:      "Cooldown expired",
				})
			}
		}
	}

	return restoredModels, restoredChannels
}

// StartChannelHealthAutoBanTask launches the periodic cooldown recovery worker
// on the master node.
func StartChannelHealthAutoBanTask() {
	channelHealthTaskOnce.Do(func() {
		gopool.Go(func() {
			ticker := time.NewTicker(channelHealthRecoveryPollInterval)
			defer ticker.Stop()
			for range ticker.C {
				if !common.IsMasterNode {
					continue
				}
				RunChannelHealthAutoRecoveryOnce(time.Now().Unix())
			}
		})
	})
}
