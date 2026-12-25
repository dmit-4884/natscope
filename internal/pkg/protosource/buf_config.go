// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package protosource

import (
	"path"
	"slices"
	"strings"

	"go.yaml.in/yaml/v3"

	"github.com/dmit-4884/natscope/internal/entities"
)

// BufLayout is the module layout from buf config files.
type BufLayout struct {
	// Modules by root, slash-relative and "" for the source root, in the order of the configs.
	Modules []BufModule
	// Raw buf.lock contents (possibly several in a workspace).
	Locks [][]byte
}

// BufModule is one module of a buf config. All paths count from the source root.
type BufModule struct {
	Root string
	// Includes, when set, are the only directories of the module that belong to it.
	Includes []string
	// Excludes are directories of the module that do not belong to it.
	Excludes []string
}

// has reports whether the module holds a file below its root.
func (m BufModule) has(file string) bool {
	in := func(dir string) bool { return UnderDir(file, dir) }
	return (len(m.Includes) == 0 || slices.ContainsFunc(m.Includes, in)) && !slices.ContainsFunc(m.Excludes, in)
}

// UnderDir reports whether file is dir or lies under it; "" is the source root.
func UnderDir(file, dir string) bool {
	return dir == "" || file == dir || strings.HasPrefix(file, dir+"/")
}

// bufConfig is what decides the layout in buf.yaml (v1 and v2) and buf.work.yaml.
type bufConfig struct {
	Modules []struct {
		Path     string   `yaml:"path"`
		Includes []string `yaml:"includes"`
		Excludes []string `yaml:"excludes"`
	} `yaml:"modules"`
	Build struct {
		Excludes []string `yaml:"excludes"`
	} `yaml:"build"`
	Directories []string `yaml:"directories"`
}

// parseBufConfig reads a config; one that is not valid YAML names nothing, like an empty one.
func parseBufConfig(content string) bufConfig {
	var c bufConfig
	if yaml.Unmarshal([]byte(content), &c) != nil {
		return bufConfig{}
	}
	return c
}

// DetectBufLayout derives the modules from collected configs; found=false means no buf config. The shallowest
// buf.work.yaml picks the modules, else every buf.yaml adds its own.
func DetectBufLayout(configs []entities.ProtoFileEntry) (*BufLayout, bool) {
	var work *entities.ProtoFileEntry
	layout := &BufLayout{}
	for i, c := range configs {
		switch path.Base(c.Path) {
		case "buf.work.yaml":
			if work == nil || strings.Count(c.Path, "/") < strings.Count(work.Path, "/") {
				work = &configs[i]
			}
		case "buf.yaml":
			layout.addModules(path.Dir(c.Path), parseBufConfig(c.Content))
		case "buf.lock":
			layout.Locks = append(layout.Locks, []byte(c.Content))
		}
	}
	if work != nil {
		described := layout.Modules
		layout.Modules = nil
		for _, d := range parseBufConfig(work.Content).Directories {
			module := BufModule{Root: joinRelDir(path.Dir(work.Path), d)}
			if i := slices.IndexFunc(described, func(m BufModule) bool { return m.Root == module.Root }); i >= 0 {
				module = described[i]
			}
			layout.add(module)
		}
		if len(layout.Modules) == 0 {
			layout.add(BufModule{})
		}
	}
	return layout, len(layout.Modules) > 0
}

// addModules adds the modules of the buf.yaml in dir. A v1 config, or a v2 one without modules, is a module at dir.
func (l *BufLayout) addModules(dir string, c bufConfig) {
	join := func(paths []string) []string {
		out := make([]string, 0, len(paths))
		for _, p := range paths {
			out = append(out, joinRelDir(dir, p))
		}
		return out
	}
	if len(c.Modules) == 0 {
		l.add(BufModule{Root: joinRelDir(dir, "."), Excludes: join(c.Build.Excludes)})
		return
	}
	for _, m := range c.Modules {
		l.add(BufModule{Root: joinRelDir(dir, m.Path), Includes: join(m.Includes), Excludes: join(m.Excludes)})
	}
}

func (l *BufLayout) add(m BufModule) {
	if !slices.ContainsFunc(l.Modules, func(known BufModule) bool { return known.Root == m.Root }) {
		l.Modules = append(l.Modules, m)
	}
}

// joinRelDir joins a slash-relative dir ("." for root) with a child; the source root is "".
func joinRelDir(dir, child string) string {
	return cleanRelPath(dir + "/" + strings.TrimSpace(child))
}

// cleanRelPath makes a path written by hand slash-relative to the source root, which is "".
func cleanRelPath(p string) string {
	p = path.Clean(strings.Trim(strings.TrimSpace(strings.ReplaceAll(p, "\\", "/")), "/"))
	if p == "." {
		return ""
	}
	return p
}
