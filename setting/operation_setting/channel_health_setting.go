package operation_setting

import (
	"fmt"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/QuantumNous/new-api/setting/config"
)

const (
	ChannelHealthSettingPrefix = "channel_health_setting"

	MaxChannelHealthMinRequests   = 100000
	MaxChannelHealthCooldownMins  = 7 * 24 * 60 // 7 days
	DefaultChannelHealthWindow    = "15m"
	DefaultModelMinRequests       = 10
	DefaultModelMinErrors         = 5
	DefaultModelSuccessThreshold  = 50.0
	DefaultModelCooldownMinutes   = 30
	DefaultChannelMinRequests     = 20
	DefaultChannelMinErrors       = 10
	DefaultChannelSuccessRate     = 40.0
	DefaultChannelCooldownMinutes = 0
)

// ChannelHealthAutoBanSetting defines automated model-level and channel-level
// banning rules evaluated from Channel Health telemetry.
type ChannelHealthAutoBanSetting struct {
	Window                            string  `json:"window"`
	ModelAutoBanEnabled               bool    `json:"model_auto_ban_enabled"`
	ModelMinRequests                  int     `json:"model_min_requests"`
	ModelMinErrors                    int     `json:"model_min_errors"`
	ModelSuccessRateThreshold         float64 `json:"model_success_rate_threshold"`
	ModelCooldownMinutes              int     `json:"model_cooldown_minutes"`
	ChannelAutoBanEnabled             bool    `json:"channel_auto_ban_enabled"`
	ChannelMinRequests                int     `json:"channel_min_requests"`
	ChannelMinErrors                  int     `json:"channel_min_errors"`
	ChannelSuccessRateThreshold       float64 `json:"channel_success_rate_threshold"`
	DisableChannelWhenAllModelsBanned bool    `json:"disable_channel_when_all_models_banned"`
	ChannelCooldownMinutes            int     `json:"channel_cooldown_minutes"`
	RespectChannelAutoBan             bool    `json:"respect_channel_auto_ban"`
}

var (
	channelHealthSettingMu       sync.RWMutex
	channelHealthSetting         = DefaultChannelHealthAutoBanSetting()
	channelHealthSettingSnapshot atomic.Pointer[ChannelHealthAutoBanSetting]
)

func DefaultChannelHealthAutoBanSetting() ChannelHealthAutoBanSetting {
	return ChannelHealthAutoBanSetting{
		Window:                            DefaultChannelHealthWindow,
		ModelAutoBanEnabled:               false,
		ModelMinRequests:                  DefaultModelMinRequests,
		ModelMinErrors:                    DefaultModelMinErrors,
		ModelSuccessRateThreshold:         DefaultModelSuccessThreshold,
		ModelCooldownMinutes:              DefaultModelCooldownMinutes,
		ChannelAutoBanEnabled:             false,
		ChannelMinRequests:                DefaultChannelMinRequests,
		ChannelMinErrors:                  DefaultChannelMinErrors,
		ChannelSuccessRateThreshold:       DefaultChannelSuccessRate,
		DisableChannelWhenAllModelsBanned: false,
		ChannelCooldownMinutes:            DefaultChannelCooldownMinutes,
		RespectChannelAutoBan:             true,
	}
}

func init() {
	def := DefaultChannelHealthAutoBanSetting()
	channelHealthSettingSnapshot.Store(&def)
	config.GlobalConfig.Register(ChannelHealthSettingPrefix, &channelHealthSetting)
}

func GetChannelHealthAutoBanSetting() ChannelHealthAutoBanSetting {
	if snap := channelHealthSettingSnapshot.Load(); snap != nil {
		return *snap
	}
	return DefaultChannelHealthAutoBanSetting()
}

func SetChannelHealthAutoBanSetting(cfg ChannelHealthAutoBanSetting) {
	normalized := NormalizeChannelHealthAutoBanSetting(cfg)
	channelHealthSettingMu.Lock()
	channelHealthSetting = normalized
	channelHealthSettingSnapshot.Store(&normalized)
	channelHealthSettingMu.Unlock()
}

// RefreshChannelHealthAutoBanSnapshot publishes the latest values reflected into
// channelHealthSetting by config.GlobalConfig to the lock-free atomic snapshot.
func RefreshChannelHealthAutoBanSnapshot() {
	channelHealthSettingMu.Lock()
	normalized := NormalizeChannelHealthAutoBanSetting(channelHealthSetting)
	channelHealthSetting = normalized
	channelHealthSettingSnapshot.Store(&normalized)
	channelHealthSettingMu.Unlock()
}

func NormalizeChannelHealthAutoBanSetting(cfg ChannelHealthAutoBanSetting) ChannelHealthAutoBanSetting {
	switch strings.TrimSpace(cfg.Window) {
	case "15m", "1h", "6h", "24h":
		cfg.Window = strings.TrimSpace(cfg.Window)
	default:
		cfg.Window = DefaultChannelHealthWindow
	}
	if cfg.ModelMinRequests < 1 {
		cfg.ModelMinRequests = DefaultModelMinRequests
	}
	if cfg.ModelMinRequests > MaxChannelHealthMinRequests {
		cfg.ModelMinRequests = MaxChannelHealthMinRequests
	}
	if cfg.ModelMinErrors < 1 {
		cfg.ModelMinErrors = DefaultModelMinErrors
	}
	if cfg.ModelMinErrors > MaxChannelHealthMinRequests {
		cfg.ModelMinErrors = MaxChannelHealthMinRequests
	}
	if cfg.ModelSuccessRateThreshold <= 0 || cfg.ModelSuccessRateThreshold >= 100 {
		cfg.ModelSuccessRateThreshold = DefaultModelSuccessThreshold
	}
	if cfg.ModelCooldownMinutes < 0 {
		cfg.ModelCooldownMinutes = 0
	}
	if cfg.ModelCooldownMinutes > MaxChannelHealthCooldownMins {
		cfg.ModelCooldownMinutes = MaxChannelHealthCooldownMins
	}
	if cfg.ChannelMinRequests < 1 {
		cfg.ChannelMinRequests = DefaultChannelMinRequests
	}
	if cfg.ChannelMinRequests > MaxChannelHealthMinRequests {
		cfg.ChannelMinRequests = MaxChannelHealthMinRequests
	}
	if cfg.ChannelMinErrors < 1 {
		cfg.ChannelMinErrors = DefaultChannelMinErrors
	}
	if cfg.ChannelMinErrors > MaxChannelHealthMinRequests {
		cfg.ChannelMinErrors = MaxChannelHealthMinRequests
	}
	if cfg.ChannelSuccessRateThreshold <= 0 || cfg.ChannelSuccessRateThreshold >= 100 {
		cfg.ChannelSuccessRateThreshold = DefaultChannelSuccessRate
	}
	if cfg.ChannelCooldownMinutes < 0 {
		cfg.ChannelCooldownMinutes = 0
	}
	if cfg.ChannelCooldownMinutes > MaxChannelHealthCooldownMins {
		cfg.ChannelCooldownMinutes = MaxChannelHealthCooldownMins
	}
	return cfg
}

func ValidateChannelHealthAutoBanSetting(cfg ChannelHealthAutoBanSetting) error {
	switch strings.TrimSpace(cfg.Window) {
	case "15m", "1h", "6h", "24h":
	default:
		return fmt.Errorf("evaluation window must be one of 15m, 1h, 6h, 24h")
	}
	if cfg.ModelMinRequests < 1 || cfg.ModelMinRequests > MaxChannelHealthMinRequests {
		return fmt.Errorf("model minimum requests must be between 1 and %d", MaxChannelHealthMinRequests)
	}
	if cfg.ModelMinErrors < 1 || cfg.ModelMinErrors > MaxChannelHealthMinRequests {
		return fmt.Errorf("model minimum errors must be between 1 and %d", MaxChannelHealthMinRequests)
	}
	if cfg.ModelSuccessRateThreshold <= 0 || cfg.ModelSuccessRateThreshold >= 100 {
		return fmt.Errorf("model success rate threshold must be between 1 and 99")
	}
	if cfg.ModelCooldownMinutes < 0 || cfg.ModelCooldownMinutes > MaxChannelHealthCooldownMins {
		return fmt.Errorf("model cooldown minutes must be between 0 and %d", MaxChannelHealthCooldownMins)
	}
	if cfg.ChannelMinRequests < 1 || cfg.ChannelMinRequests > MaxChannelHealthMinRequests {
		return fmt.Errorf("channel minimum requests must be between 1 and %d", MaxChannelHealthMinRequests)
	}
	if cfg.ChannelMinErrors < 1 || cfg.ChannelMinErrors > MaxChannelHealthMinRequests {
		return fmt.Errorf("channel minimum errors must be between 1 and %d", MaxChannelHealthMinRequests)
	}
	if cfg.ChannelSuccessRateThreshold <= 0 || cfg.ChannelSuccessRateThreshold >= 100 {
		return fmt.Errorf("channel success rate threshold must be between 1 and 99")
	}
	if cfg.ChannelCooldownMinutes < 0 || cfg.ChannelCooldownMinutes > MaxChannelHealthCooldownMins {
		return fmt.Errorf("channel cooldown minutes must be between 0 and %d", MaxChannelHealthCooldownMins)
	}
	return nil
}

func (cfg ChannelHealthAutoBanSetting) ToOptionMap() map[string]string {
	prefix := ChannelHealthSettingPrefix + "."
	return map[string]string{
		prefix + "window":                                 cfg.Window,
		prefix + "model_auto_ban_enabled":                 strconv.FormatBool(cfg.ModelAutoBanEnabled),
		prefix + "model_min_requests":                     strconv.Itoa(cfg.ModelMinRequests),
		prefix + "model_min_errors":                       strconv.Itoa(cfg.ModelMinErrors),
		prefix + "model_success_rate_threshold":           strconv.FormatFloat(cfg.ModelSuccessRateThreshold, 'f', -1, 64),
		prefix + "model_cooldown_minutes":                 strconv.Itoa(cfg.ModelCooldownMinutes),
		prefix + "channel_auto_ban_enabled":               strconv.FormatBool(cfg.ChannelAutoBanEnabled),
		prefix + "channel_min_requests":                   strconv.Itoa(cfg.ChannelMinRequests),
		prefix + "channel_min_errors":                     strconv.Itoa(cfg.ChannelMinErrors),
		prefix + "channel_success_rate_threshold":         strconv.FormatFloat(cfg.ChannelSuccessRateThreshold, 'f', -1, 64),
		prefix + "disable_channel_when_all_models_banned": strconv.FormatBool(cfg.DisableChannelWhenAllModelsBanned),
		prefix + "channel_cooldown_minutes":               strconv.Itoa(cfg.ChannelCooldownMinutes),
		prefix + "respect_channel_auto_ban":               strconv.FormatBool(cfg.RespectChannelAutoBan),
	}
}
