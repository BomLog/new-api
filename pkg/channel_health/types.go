package channelhealth

import "time"

type HealthStatus string

const (
	StatusIdle      HealthStatus = "idle"
	StatusHealthy   HealthStatus = "healthy"
	StatusDegraded  HealthStatus = "degraded"
	StatusUnhealthy HealthStatus = "unhealthy"
)

const (
	Window15m   = "15m"
	Window1h    = "1h"
	Window6h    = "6h"
	WindowToday = "today"
	Window24h   = "24h"
	Window7d    = "7d"
)

type WindowSpec struct {
	Name            string
	Duration        time.Duration
	BucketSeconds   int64
	TimelineBuckets int
	UseHourBuckets  bool
	CalendarToday   bool
}

func ResolveWindow(raw string) WindowSpec {
	switch raw {
	case Window15m:
		return WindowSpec{
			Name:            Window15m,
			Duration:        15 * time.Minute,
			BucketSeconds:   60,
			TimelineBuckets: 15,
		}
	case Window1h:
		return WindowSpec{
			Name:            Window1h,
			Duration:        time.Hour,
			BucketSeconds:   60,
			TimelineBuckets: 20,
		}
	case Window6h:
		return WindowSpec{
			Name:            Window6h,
			Duration:        6 * time.Hour,
			BucketSeconds:   60,
			TimelineBuckets: 24,
		}
	case WindowToday:
		return WindowSpec{
			Name:            WindowToday,
			Duration:        24 * time.Hour,
			BucketSeconds:   60,
			TimelineBuckets: 24,
			CalendarToday:   true,
		}
	case Window7d:
		return WindowSpec{
			Name:            Window7d,
			Duration:        7 * 24 * time.Hour,
			BucketSeconds:   3600,
			TimelineBuckets: 28,
			UseHourBuckets:  true,
		}
	case Window24h, "":
		fallthrough
	default:
		return WindowSpec{
			Name:            Window24h,
			Duration:        24 * time.Hour,
			BucketSeconds:   60,
			TimelineBuckets: 24,
		}
	}
}

// WindowBounds returns the inclusive window [startTs, endTs] and effective
// positive windowSeconds used for rate calculations. For WindowToday it starts
// at local midnight of now and clamps windowSeconds to at least 60s to prevent
// division-by-zero or midnight rate spikes.
func WindowBounds(spec WindowSpec, now time.Time) (startTs, endTs, windowSeconds int64) {
	endTs = now.Unix()
	if spec.CalendarToday {
		midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
		startTs = midnight.Unix()
		windowSeconds = max(endTs-startTs, int64(60))
		return startTs, endTs, windowSeconds
	}
	windowSeconds = max(int64(spec.Duration.Seconds()), int64(60))
	startTs = endTs - windowSeconds
	return startTs, endTs, windowSeconds
}

func ClassifyHealthStatus(totalRequests, successCount int64) HealthStatus {
	if totalRequests <= 0 {
		return StatusIdle
	}
	rate := float64(successCount) / float64(totalRequests)
	switch {
	case rate >= 0.95:
		return StatusHealthy
	case rate >= 0.80:
		return StatusDegraded
	default:
		return StatusUnhealthy
	}
}

type AttemptSample struct {
	ChannelId    int
	Model        string
	Success      bool
	LatencyMs    int64
	StatusCode   int
	ErrorCode    string
	ErrorType    string
	ErrorMessage string
	Timestamp    int64
}

type ErrorCodeStat struct {
	Key             string  `json:"key"`
	StatusCode      int     `json:"status_code"`
	ErrorCode       string  `json:"error_code"`
	ErrorType       string  `json:"error_type,omitempty"`
	Count           int64   `json:"count"`
	Share           float64 `json:"share"`
	ErrorsPerHour   float64 `json:"errors_per_hour"`
	ErrorsPerMinute float64 `json:"errors_per_minute"`
	AffectedModels  int     `json:"affected_models,omitempty"`
	LastOccurredAt  int64   `json:"last_occurred_at"`
	SampleMessage   string  `json:"sample_message,omitempty"`
}

type TimelinePoint struct {
	Ts            int64   `json:"ts"`
	TotalRequests int64   `json:"total_requests"`
	SuccessCount  int64   `json:"success_count"`
	ErrorCount    int64   `json:"error_count"`
	SuccessRate   float64 `json:"success_rate"`
}

type ModelHealth struct {
	ModelName        string          `json:"model_name"`
	Configured       bool            `json:"configured"`
	Disabled         bool            `json:"disabled"`
	DisabledReason   string          `json:"disabled_reason,omitempty"`
	DisabledAt       int64           `json:"disabled_at,omitempty"`
	AutoEnableAt     int64           `json:"auto_enable_at,omitempty"`
	Status           HealthStatus    `json:"status"`
	TotalRequests    int64           `json:"total_requests"`
	SuccessCount     int64           `json:"success_count"`
	ErrorCount       int64           `json:"error_count"`
	SuccessRate      float64         `json:"success_rate"`
	ErrorRate        float64         `json:"error_rate"`
	ErrorsPerHour    float64         `json:"errors_per_hour"`
	ErrorsPerMinute  float64         `json:"errors_per_minute"`
	AvgLatencyMs     int64           `json:"avg_latency_ms"`
	LastRequestAt    int64           `json:"last_request_at"`
	LastErrorAt      int64           `json:"last_error_at"`
	LastErrorCode    string          `json:"last_error_code,omitempty"`
	LastStatusCode   int             `json:"last_status_code,omitempty"`
	LastErrorMessage string          `json:"last_error_message,omitempty"`
	ErrorCodes       []ErrorCodeStat `json:"error_codes"`
	Timeline         []TimelinePoint `json:"timeline"`
}

type ChannelHealthReport struct {
	ChannelId             int             `json:"channel_id"`
	ChannelName           string          `json:"channel_name"`
	ChannelStatus         int             `json:"channel_status"`
	AutoBan               bool            `json:"auto_ban"`
	StatusReason          string          `json:"status_reason,omitempty"`
	AutoEnableAt          int64           `json:"auto_enable_at,omitempty"`
	DisabledModelsCount   int             `json:"disabled_models_count"`
	Window                string          `json:"window"`
	WindowSeconds         int64           `json:"window_seconds"`
	WindowStart           int64           `json:"window_start"`
	WindowEnd             int64           `json:"window_end"`
	GeneratedAt           int64           `json:"generated_at"`
	Status                HealthStatus    `json:"status"`
	TotalRequests         int64           `json:"total_requests"`
	SuccessCount          int64           `json:"success_count"`
	ErrorCount            int64           `json:"error_count"`
	SuccessRate           float64         `json:"success_rate"`
	ErrorRate             float64         `json:"error_rate"`
	ErrorsPerHour         float64         `json:"errors_per_hour"`
	ErrorsPerMinute       float64         `json:"errors_per_minute"`
	AvgLatencyMs          int64           `json:"avg_latency_ms"`
	LastRequestAt         int64           `json:"last_request_at"`
	LastErrorAt           int64           `json:"last_error_at"`
	TotalModels           int             `json:"total_models"`
	ActiveModels          int             `json:"active_models"`
	HealthyModels         int             `json:"healthy_models"`
	DegradedModels        int             `json:"degraded_models"`
	UnhealthyModels       int             `json:"unhealthy_models"`
	IdleModels            int             `json:"idle_models"`
	ErrorLogEnabled       bool            `json:"error_log_enabled"`
	HasHistoricalBackfill bool            `json:"has_historical_backfill"`
	ErrorCodes            []ErrorCodeStat `json:"error_codes"`
	Timeline              []TimelinePoint `json:"timeline"`
	Models                []ModelHealth   `json:"models"`
}

type ChannelHealthSummary struct {
	ChannelId           int             `json:"channel_id"`
	ChannelName         string          `json:"channel_name,omitempty"`
	ChannelType         int             `json:"channel_type,omitempty"`
	ChannelStatus       int             `json:"channel_status,omitempty"`
	Groups              []string        `json:"groups,omitempty"`
	Tag                 string          `json:"tag,omitempty"`
	AutoBan             bool            `json:"auto_ban"`
	StatusReason        string          `json:"status_reason,omitempty"`
	AutoEnableAt        int64           `json:"auto_enable_at,omitempty"`
	DisabledModelsCount int             `json:"disabled_models_count"`
	TotalModels         int             `json:"total_models,omitempty"`
	Status              HealthStatus    `json:"status"`
	TotalRequests       int64           `json:"total_requests"`
	SuccessCount        int64           `json:"success_count"`
	ErrorCount          int64           `json:"error_count"`
	SuccessRate         float64         `json:"success_rate"`
	ErrorRate           float64         `json:"error_rate"`
	ErrorsPerHour       float64         `json:"errors_per_hour"`
	ErrorsPerMinute     float64         `json:"errors_per_minute"`
	AvgLatencyMs        int64           `json:"avg_latency_ms"`
	ActiveModels        int             `json:"active_models"`
	UnhealthyModels     int             `json:"unhealthy_models"`
	DegradedModels      int             `json:"degraded_models"`
	TopErrorCode        string          `json:"top_error_code,omitempty"`
	TopStatusCode       int             `json:"top_status_code,omitempty"`
	TopErrorCount       int64           `json:"top_error_count,omitempty"`
	LastErrorAt         int64           `json:"last_error_at"`
	Timeline            []TimelinePoint `json:"timeline,omitempty"`
}

// EvaluationMetrics holds aggregated counts for a single model or channel
// within an effective evaluation window (respecting post-restore baselines).
type EvaluationMetrics struct {
	TotalRequests int64   `json:"total_requests"`
	SuccessCount  int64   `json:"success_count"`
	ErrorCount    int64   `json:"error_count"`
	SuccessRate   float64 `json:"success_rate"`
}

type EvaluationSnapshot struct {
	Window          string                       `json:"window"`
	EvaluatedAt     int64                        `json:"evaluated_at"`
	Channel         EvaluationMetrics            `json:"channel"`
	Models          map[string]EvaluationMetrics `json:"models"`
	ConfiguredCount int                          `json:"configured_count"`
}
