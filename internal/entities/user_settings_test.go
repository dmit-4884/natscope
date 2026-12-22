// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// TestUserSettings_ApplyUpdate_ExportRangeLimit checks that zero brings the default back, and an update without the
// limit keeps it.
func TestUserSettings_ApplyUpdate_ExportRangeLimit(t *testing.T) {
	t.Parallel()
	settings := UserSettingsNew()

	settings.ApplyUpdate(&UserSettingsUpdate{Messages: &MessageSettings{ExportRangeLimit: new(int32(500))}})
	settings.ApplyUpdate(&UserSettingsUpdate{Messages: &MessageSettings{}})
	assert.Equal(t, new(int32(500)), settings.Messages.ExportRangeLimit)

	settings.ApplyUpdate(&UserSettingsUpdate{Messages: &MessageSettings{ExportRangeLimit: new(int32(0))}})
	assert.Nil(t, settings.Messages.ExportRangeLimit)
}
