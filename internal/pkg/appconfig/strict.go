// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package appconfig

import (
	"cmp"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"

	"github.com/altessa-s/go-atlas-core/runtime/appinfo"

	corestrings "github.com/altessa-s/go-atlas-core/text/strings"
)

// validateConfigPath rejects a single config file whose extension the yaml3 loader would skip.
func validateConfigPath(filePath string) error {
	info, err := os.Stat(filePath)
	if err != nil || info.IsDir() {
		// Missing path or directory mode: the real loader handles both.
		return nil
	}
	ext := strings.ToLower(filepath.Ext(filePath))
	if ext != ".yaml" && ext != ".yml" {
		return fmt.Errorf("unsupported config file extension %q (expected .yaml or .yml): %s", filepath.Ext(filePath), filePath)
	}
	return nil
}

// envDelimiter joins the levels of an environment variable name, as the loader does.
const envDelimiter = "__"

// normalizeEnv makes the variables of the config read as its reference says: an empty one counts as unset, and a boolean
// takes yes/no, on/off and y/n like the config file does.
func normalizeEnv() {
	eachEnvKey(reflect.TypeFor[Config](), appinfo.EnvKeyPrefix(), nil, func(name string, boolean bool) {
		value, ok := os.LookupEnv(name)
		switch {
		case !ok:
		case value == "":
			_ = os.Unsetenv(name)
		case boolean:
			switch strings.ToLower(strings.TrimSpace(value)) {
			case "yes", "y", "on":
				_ = os.Setenv(name, "true")
			case "no", "n", "off":
				_ = os.Setenv(name, "false")
			}
		}
	})
}

// eachEnvKey visits the variable of every plain value in the config struct t. outer are the structs around it, which keeps
// a type that holds itself from looping.
func eachEnvKey(t reflect.Type, prefix string, outer []reflect.Type, visit func(name string, boolean bool)) {
	for field := range t.Fields() {
		if !field.IsExported() {
			continue
		}
		tag, _, _ := strings.Cut(field.Tag.Get("yaml"), ",")
		name := prefix + corestrings.ToScreamingSnakeCase(cmp.Or(tag, field.Name))
		ft := field.Type
		if ft.Kind() == reflect.Pointer {
			ft = ft.Elem()
		}
		switch {
		case ft.Kind() != reflect.Struct:
			visit(name, ft.Kind() == reflect.Bool)
		case slices.Contains(outer, ft):
		case field.Anonymous:
			eachEnvKey(ft, prefix, append(outer, t), visit)
		default:
			eachEnvKey(ft, name+envDelimiter, append(outer, t), visit)
		}
	}
}
