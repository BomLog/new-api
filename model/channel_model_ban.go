package model

import (
	"fmt"
	"maps"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

const (
	ChannelModelBanSourceHealthAuto = "health_auto"
	ChannelModelBanSourceManual     = "manual"

	otherInfoDisabledModelsKey     = "disabled_models"
	otherInfoModelBanResetAtKey    = "model_ban_reset_at"
	otherInfoHealthAutoEnableAtKey = "health_auto_enable_at"
	otherInfoHealthBanResetAtKey   = "health_ban_reset_at"
	otherInfoStatusReasonKey       = "status_reason"
)

// ChannelDisabledModelInfo describes a single disabled model on a channel.
// It is persisted inside channels.other_info["disabled_models"] so no schema
// migration is needed and the configured model list remains intact for recovery.
type ChannelDisabledModelInfo struct {
	Reason       string `json:"reason,omitempty"`
	DisabledAt   int64  `json:"disabled_at"`
	AutoEnableAt int64  `json:"auto_enable_at,omitempty"`
	Source       string `json:"source,omitempty"`
}

func (channel *Channel) GetDisabledModels() map[string]ChannelDisabledModelInfo {
	if channel == nil || strings.TrimSpace(channel.OtherInfo) == "" {
		return nil
	}
	info := channel.GetOtherInfo()
	return parseDisabledModelsFromOtherInfo(info)
}

func (channel *Channel) IsModelDisabled(modelName string) bool {
	if channel == nil || modelName == "" {
		return false
	}
	disabled := channel.GetDisabledModels()
	if len(disabled) == 0 {
		return false
	}
	_, ok := disabled[modelName]
	return ok
}

func (channel *Channel) GetModelBanResetMap() map[string]int64 {
	if channel == nil || strings.TrimSpace(channel.OtherInfo) == "" {
		return nil
	}
	return parseInt64MapFromOtherInfo(channel.GetOtherInfo(), otherInfoModelBanResetAtKey)
}

func (channel *Channel) GetHealthAutoEnableAt() int64 {
	if channel == nil || strings.TrimSpace(channel.OtherInfo) == "" {
		return 0
	}
	return parseInt64Field(channel.GetOtherInfo()[otherInfoHealthAutoEnableAtKey])
}

func (channel *Channel) GetHealthBanResetAt() int64 {
	if channel == nil || strings.TrimSpace(channel.OtherInfo) == "" {
		return 0
	}
	return parseInt64Field(channel.GetOtherInfo()[otherInfoHealthBanResetAtKey])
}

func (channel *Channel) GetStatusReason() string {
	if channel == nil || strings.TrimSpace(channel.OtherInfo) == "" {
		return ""
	}
	reason, _ := channel.GetOtherInfo()[otherInfoStatusReasonKey].(string)
	return strings.TrimSpace(reason)
}

// DisableChannelModel marks a single model on a channel as disabled without
// removing it from channel.Models, updates its abilities rows to enabled=false,
// refreshes the in-memory channel cache, and broadcasts SyncTopicChannels.
func DisableChannelModel(channelId int, modelName, reason, source string, autoEnableAt int64) (bool, error) {
	modelName = strings.TrimSpace(modelName)
	if channelId <= 0 || modelName == "" {
		return false, fmt.Errorf("invalid channel id or model name")
	}
	now := common.GetTimestamp()
	written, err := UpdateChannelOtherInfo(channelId, func(channel *Channel) (map[string]any, error) {
		info := channel.GetOtherInfo()
		disabled := parseDisabledModelsFromOtherInfo(info)
		if disabled == nil {
			disabled = make(map[string]ChannelDisabledModelInfo)
		}
		if existing, exists := disabled[modelName]; exists &&
			existing.Reason == reason &&
			existing.AutoEnableAt == autoEnableAt &&
			existing.Source == source {
			return nil, nil
		}
		disabled[modelName] = ChannelDisabledModelInfo{
			Reason:       strings.TrimSpace(reason),
			DisabledAt:   now,
			AutoEnableAt: max(autoEnableAt, int64(0)),
			Source:       source,
		}
		info[otherInfoDisabledModelsKey] = disabled
		channel.SetOtherInfo(info)
		return map[string]any{}, nil
	})
	if err != nil {
		return false, err
	}
	if err := UpdateAbilityModelStatus(channelId, modelName, false); err != nil {
		return written, err
	}
	if written {
		InitChannelCache()
		BumpSyncTopic(SyncTopicChannels)
	}
	return written, nil
}

// EnableChannelModel restores a previously disabled model on a channel, records
// a fresh ban-evaluation baseline timestamp so historical pre-ban failures do
// not immediately re-trigger auto-ban, updates abilities (if the channel is
// currently enabled), refreshes cache, and broadcasts SyncTopicChannels.
func EnableChannelModel(channelId int, modelName string) (bool, error) {
	return EnableChannelModelAt(channelId, modelName, common.GetTimestamp())
}

func EnableChannelModelAt(channelId int, modelName string, resetAt int64) (bool, error) {
	modelName = strings.TrimSpace(modelName)
	if channelId <= 0 || modelName == "" {
		return false, fmt.Errorf("invalid channel id or model name")
	}
	if resetAt <= 0 {
		resetAt = common.GetTimestamp()
	}
	channelEnabled := false
	written, err := UpdateChannelOtherInfo(channelId, func(channel *Channel) (map[string]any, error) {
		channelEnabled = channel.Status == common.ChannelStatusEnabled
		info := channel.GetOtherInfo()
		disabled := parseDisabledModelsFromOtherInfo(info)
		if _, exists := disabled[modelName]; !exists {
			return nil, nil
		}
		delete(disabled, modelName)
		if len(disabled) == 0 {
			delete(info, otherInfoDisabledModelsKey)
		} else {
			info[otherInfoDisabledModelsKey] = disabled
		}
		resets := parseInt64MapFromOtherInfo(info, otherInfoModelBanResetAtKey)
		if resets == nil {
			resets = make(map[string]int64)
		}
		resets[modelName] = resetAt
		info[otherInfoModelBanResetAtKey] = resets
		channel.SetOtherInfo(info)
		return map[string]any{}, nil
	})
	if err != nil {
		return false, err
	}
	if written {
		if channelEnabled {
			if err := UpdateAbilityModelStatus(channelId, modelName, true); err != nil {
				return true, err
			}
		}
		InitChannelCache()
		BumpSyncTopic(SyncTopicChannels)
	}
	return written, nil
}

// EnableAllChannelModels clears every disabled model entry on a channel and
// resets their health ban baselines.
func EnableAllChannelModels(channelId int) (int, error) {
	if channelId <= 0 {
		return 0, fmt.Errorf("invalid channel id")
	}
	now := common.GetTimestamp()
	restoredCount := 0
	channelEnabled := false
	written, err := UpdateChannelOtherInfo(channelId, func(channel *Channel) (map[string]any, error) {
		channelEnabled = channel.Status == common.ChannelStatusEnabled
		info := channel.GetOtherInfo()
		disabled := parseDisabledModelsFromOtherInfo(info)
		if len(disabled) == 0 {
			return nil, nil
		}
		resets := parseInt64MapFromOtherInfo(info, otherInfoModelBanResetAtKey)
		if resets == nil {
			resets = make(map[string]int64, len(disabled))
		}
		for modelName := range disabled {
			resets[modelName] = now
			restoredCount++
		}
		delete(info, otherInfoDisabledModelsKey)
		info[otherInfoModelBanResetAtKey] = resets
		channel.SetOtherInfo(info)
		return map[string]any{}, nil
	})
	if err != nil {
		return 0, err
	}
	if written {
		if channelEnabled {
			if err := UpdateAbilityStatus(channelId, true); err != nil {
				return restoredCount, err
			}
		}
		InitChannelCache()
		BumpSyncTopic(SyncTopicChannels)
	}
	return restoredCount, nil
}

// SetChannelHealthAutoEnableAt stores the cooldown auto-recovery timestamp for
// a channel auto-disabled by the Channel Health policy.
func SetChannelHealthAutoEnableAt(channelId int, autoEnableAt int64) error {
	if channelId <= 0 {
		return fmt.Errorf("invalid channel id")
	}
	_, err := UpdateChannelOtherInfo(channelId, func(channel *Channel) (map[string]any, error) {
		info := channel.GetOtherInfo()
		if autoEnableAt > 0 {
			info[otherInfoHealthAutoEnableAtKey] = autoEnableAt
		} else {
			delete(info, otherInfoHealthAutoEnableAtKey)
		}
		channel.SetOtherInfo(info)
		return map[string]any{}, nil
	})
	return err
}

// MarkChannelHealthRestored clears any pending health cooldown auto-recovery
// timestamp and records a fresh health ban baseline so pre-ban errors do not
// immediately re-disable the channel.
func MarkChannelHealthRestored(channelId int) error {
	return MarkChannelHealthRestoredAt(channelId, common.GetTimestamp())
}

func MarkChannelHealthRestoredAt(channelId int, resetAt int64) error {
	if channelId <= 0 {
		return fmt.Errorf("invalid channel id")
	}
	if resetAt <= 0 {
		resetAt = common.GetTimestamp()
	}
	_, err := UpdateChannelOtherInfo(channelId, func(channel *Channel) (map[string]any, error) {
		info := channel.GetOtherInfo()
		delete(info, otherInfoHealthAutoEnableAtKey)
		info[otherInfoHealthBanResetAtKey] = resetAt
		channel.SetOtherInfo(info)
		return map[string]any{}, nil
	})
	return err
}

func parseDisabledModelsFromOtherInfo(info map[string]any) map[string]ChannelDisabledModelInfo {
	if len(info) == 0 {
		return nil
	}
	raw, ok := info[otherInfoDisabledModelsKey]
	if !ok || raw == nil {
		return nil
	}
	if typed, ok := raw.(map[string]ChannelDisabledModelInfo); ok {
		if len(typed) == 0 {
			return nil
		}
		return maps.Clone(typed)
	}
	bytes, err := common.Marshal(raw)
	if err != nil {
		return nil
	}
	var parsed map[string]ChannelDisabledModelInfo
	if err := common.Unmarshal(bytes, &parsed); err != nil || len(parsed) == 0 {
		return nil
	}
	return parsed
}

func parseInt64MapFromOtherInfo(info map[string]any, key string) map[string]int64 {
	if len(info) == 0 {
		return nil
	}
	raw, ok := info[key]
	if !ok || raw == nil {
		return nil
	}
	if typed, ok := raw.(map[string]int64); ok {
		return maps.Clone(typed)
	}
	m, ok := raw.(map[string]any)
	if !ok || len(m) == 0 {
		return nil
	}
	out := make(map[string]int64, len(m))
	for k, v := range m {
		if ts := parseInt64Field(v); ts > 0 {
			out[k] = ts
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func parseInt64Field(raw any) int64 {
	switch v := raw.(type) {
	case int64:
		return v
	case int:
		return int64(v)
	case float64:
		return int64(v)
	case string:
		parsed, _ := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
		return parsed
	default:
		return 0
	}
}
