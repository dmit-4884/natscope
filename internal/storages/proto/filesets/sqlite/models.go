// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/storages/proto/filesets/sqlite/sqlcgen"
)

func toFileSet(set sqlcgen.FileSetRow, files []sqlcgen.FileRow) *entities.ProtoFileSet {
	out := &entities.ProtoFileSet{
		SourceID:  set.SourceID,
		Revision:  set.Revision,
		FetchedAt: time.UnixMilli(set.FetchedAt).UTC(),
	}
	for _, f := range files {
		entry := entities.ProtoFileEntry{Path: f.Path, Content: f.Content}
		if f.Config {
			out.Configs = append(out.Configs, entry)
		} else {
			out.Files = append(out.Files, entry)
		}
	}
	return out
}

func fromFileSet(s *entities.ProtoFileSet) sqlcgen.InsertFileSetParams {
	return sqlcgen.InsertFileSetParams{SourceID: s.SourceID, Revision: s.Revision, FetchedAt: s.FetchedAt.UnixMilli()}
}

func filesOf(s *entities.ProtoFileSet) []sqlcgen.InsertFileParams {
	out := make([]sqlcgen.InsertFileParams, 0, len(s.Files)+len(s.Configs))
	add := func(entries []entities.ProtoFileEntry, config bool) {
		for _, e := range entries {
			out = append(out, sqlcgen.InsertFileParams{
				SourceID: s.SourceID, Revision: s.Revision, Path: e.Path, Config: config, Content: e.Content,
			})
		}
	}
	add(s.Files, false)
	add(s.Configs, true)
	return out
}
