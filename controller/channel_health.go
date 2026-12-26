package controller

import (
	"cmp"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	channelhealth "github.com/QuantumNous/new-api/pkg/channel_health"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

const maxChannelHealthSummaryIDs = 200

// GetChannelHealth returns per-model recent success rates, error frequency,
// error code breakdown, and health timeline for a single channel.
func GetChannelHealth(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid channel ID"))
		return
	}

	channel, err := model.GetChannelById(id, true)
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
		channels, err := model.GetAllChannels(0, 0, true, false)
		if err != nil {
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
			summary.AutoBan = ch.GetAutoBan()
			summary.StatusReason = ch.GetStatusReason()
			summary.AutoEnableAt = ch.GetHealthAutoEnableAt()
			summary.DisabledModelsCount = len(ch.GetDisabledModels())
			summary.TotalModels = len(ch.GetModels())
			items[id] = summary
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

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"window":   spec.Name,
			"items":    items,
			"channels": ordered,
		},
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
	channel, err := model.GetChannelById(id, true)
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
	var req updateChannelHealthChannelStatusRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	channel, err := model.GetChannelById(id, true)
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
