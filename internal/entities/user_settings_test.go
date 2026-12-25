// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestUserSettings_ApplyUpdate_KeepsWhatTheUpdateLeavesOut(t *testing.T) {
	t.Parallel()
	settings := UserSettingsNew()

	settings.ApplyUpdate(&UserSettingsUpdate{Messages: &MessageSettings{ExportRangeLimit: new(int32(500))}})
	settings.ApplyUpdate(&UserSettingsUpdate{Messages: &MessageSettings{}})
	assert.Equal(t, new(int32(500)), settings.Messages.ExportRangeLimit)
}
