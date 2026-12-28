package console_setting

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestValidateAndSortAnnouncements(t *testing.T) {
	prev := GetConsoleSetting().Announcements
	t.Cleanup(func() {
		GetConsoleSetting().Announcements = prev
	})

	validJSON := `[
		{"id":1,"title":"Routine Update","content":"Older pinned notice","publishDate":"2026-12-20T10:00:00Z","type":"default","pinned":true,"link":"/status"},
		{"id":2,"title":"New Models Live","content":"` + strings.Repeat("a", 1500) + `","publishDate":"2026-12-28T10:00:00Z","type":"success","extra":"Supports 1M context","link":"https://docs.example.com/models"}
	]`
	require.NoError(t, ValidateConsoleSettings(validJSON, "Announcements"))

	GetConsoleSetting().Announcements = validJSON
	sorted := GetAnnouncements()
	require.Len(t, sorted, 2)
	assert.EqualValues(t, 1, sorted[0]["id"])
	assert.EqualValues(t, 2, sorted[1]["id"])

	invalidCases := []struct {
		name string
		raw  string
	}{
		{
			name: "javascript scheme link blocked",
			raw:  `[{"content":"xss","publishDate":"2026-12-28T10:00:00Z","type":"default","link":"javascript:alert(1)"}]`,
		},
		{
			name: "protocol-relative link blocked",
			raw:  `[{"content":"open-redirect","publishDate":"2026-12-28T10:00:00Z","type":"default","link":"//evil.example.com"}]`,
		},
		{
			name: "title exceeds 120 chars",
			raw:  `[{"title":"` + strings.Repeat("t", 121) + `","content":"ok","publishDate":"2026-12-28T10:00:00Z","type":"default"}]`,
		},
		{
			name: "content exceeds 2000 chars",
			raw:  `[{"content":"` + strings.Repeat("c", 2001) + `","publishDate":"2026-12-28T10:00:00Z","type":"default"}]`,
		},
	}
	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			require.Error(t, ValidateConsoleSettings(tc.raw, "Announcements"))
		})
	}
}
