// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nkeys"

	"github.com/altessa-s/go-atlas-core/types/ptr"
	"github.com/altessa-s/go-tlsutils"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// Defaults for connections that don't pin their own values: short connect
// timeout, infinite retries, slow reconnect cadence (long-lived UI viewer).
const (
	defaultConnectTimeout = 10 * time.Second
	defaultReconnectWait  = 2 * time.Second
	infiniteReconnects    = -1

	// With these a server that stopped answering is given up after a minute instead of the six of nats.go.
	defaultPingInterval = 20 * time.Second
	defaultMaxPings     = 2
)

// buildOptions builds nats.Option from a SavedConnection. Pure translation,
// no I/O or service state.
func buildOptions(saved *entities.SavedConnection) ([]nats.Option, error) {
	var opts []nats.Option

	authOpts, err := buildAuthOptions(saved.Auth)
	if err != nil {
		return nil, err
	}
	opts = append(opts, authOpts...)
	tlsOpts, err := buildTLSOptions(saved.TLS)
	if err != nil {
		return nil, err
	}
	opts = append(opts, tlsOpts...)
	opts = append(opts, buildConnectionOptions(saved.Connection)...)
	opts = append(opts, buildReconnectOptions(saved.Reconnect)...)
	opts = append(opts, buildPingOptions(saved.Ping)...)

	if saved.Connection == nil || saved.Connection.ConnectTimeout == nil {
		opts = append(opts, nats.Timeout(defaultConnectTimeout))
	}
	if saved.Reconnect == nil || saved.Reconnect.MaxReconnects == nil {
		opts = append(opts, nats.MaxReconnects(infiniteReconnects))
	}
	if saved.Reconnect == nil || saved.Reconnect.ReconnectWait == nil {
		opts = append(opts, nats.ReconnectWait(defaultReconnectWait))
	}

	if saved.Ping == nil || saved.Ping.PingInterval == nil {
		opts = append(opts, nats.PingInterval(defaultPingInterval))
	}
	if saved.Ping == nil || saved.Ping.MaxPingsOutstanding == nil {
		opts = append(opts, nats.MaxPingsOutstanding(defaultMaxPings))
	}

	return opts, nil
}

// buildTestOptions builds nats.Option from an ad-hoc test request: auth, TLS, inbox prefix and the connect timeout.
func buildTestOptions(in *entities.TestConnectionRequest, connectTimeout time.Duration) ([]nats.Option, entities.ConnectionCheckStep, error) {
	var opts []nats.Option //nolint:prealloc // fan-in from variadic helpers; final size unknown

	authOpts, err := buildAuthOptions(in.Auth)
	if err != nil {
		return nil, entities.CheckStepAuth, err
	}
	opts = append(opts, authOpts...)
	tlsOpts, err := buildTLSOptions(in.TLS)
	if err != nil {
		return nil, entities.CheckStepTLS, err
	}
	opts = append(opts, tlsOpts...)
	if in.Connection != nil && in.Connection.InboxPrefix != nil && *in.Connection.InboxPrefix != "" {
		opts = append(opts, nats.CustomInboxPrefix(*in.Connection.InboxPrefix))
	}

	opts = append(opts, nats.Timeout(connectTimeout))

	return opts, entities.CheckStepUnspecified, nil
}

// buildAuthOptions translates the auth config into nats.Options; an NKey seed or credentials that do not parse are an error.
func buildAuthOptions(auth *entities.AuthConfig) ([]nats.Option, error) {
	if auth == nil {
		return nil, nil
	}

	var opts []nats.Option

	switch auth.Method {
	case entities.AuthMethodToken:
		if auth.Token != nil && *auth.Token != "" {
			opts = append(opts, nats.Token(*auth.Token))
		}
	case entities.AuthMethodUserPass:
		if auth.Username != nil && auth.Password != nil {
			opts = append(opts, nats.UserInfo(*auth.Username, *auth.Password))
		}
	case entities.AuthMethodNKey:
		if auth.NkeySeed != nil && *auth.NkeySeed != "" {
			kp, err := nkeys.FromSeed([]byte(*auth.NkeySeed))
			if err != nil {
				return nil, invalidNKeySeed(err)
			}
			pub, err := kp.PublicKey()
			if err != nil {
				return nil, invalidNKeySeed(err)
			}
			opts = append(opts, nats.Nkey(pub, kp.Sign))
		}
	case entities.AuthMethodCredentials:
		credentials, err := credentialsOption(auth)
		if err != nil {
			return nil, err
		}
		opts = append(opts, credentials)
	case entities.AuthMethodNone:
		// No auth; explicit case for exhaustiveness.
	default:
		return nil, &errs.NATSValidationError{
			Description: fmt.Sprintf("the connection has an unknown auth method %d: choose one in its settings", auth.Method),
		}
	}

	return opts, nil
}

// userJWT is the form of a JWT: three base64 parts.
var userJWT = regexp.MustCompile(`^[\w=-]+(\.[\w=-]+){2}$`)

// credentialsOption signs in with the .creds text of auth, or with its JWT and NKey seed when it has none. The SDK reads
// both only while it dials, and reports a dial that failed on them as a server out of reach.
func credentialsOption(auth *entities.AuthConfig) (nats.Option, error) {
	jwt, seed := []byte(ptr.Unwrap(auth.JWT)), []byte(ptr.Unwrap(auth.NkeySeed))
	if text := ptr.Unwrap(auth.Credentials); text != "" {
		jwt, seed = []byte(text), []byte(text)
	}

	token, err := nkeys.ParseDecoratedJWT(jwt)
	if err != nil || !userJWT.MatchString(strings.TrimSpace(token)) {
		return nil, &errs.NATSValidationError{
			Description: "the credentials of the connection hold no user JWT: paste the whole .creds file",
			Cause:       err,
		}
	}
	keys, err := nkeys.ParseDecoratedNKey(seed)
	if err != nil {
		return nil, &errs.NATSValidationError{
			Description: fmt.Sprintf("the credentials of the connection hold no valid NKey seed (%v): paste the whole .creds file", err),
			Cause:       err,
		}
	}
	keys.Wipe()
	return nats.UserCredentialBytes(jwt, seed), nil
}

// invalidNKeySeed reports an NKey seed that does not parse.
func invalidNKeySeed(cause error) error {
	return &errs.NATSValidationError{
		Description: fmt.Sprintf("the NKey seed of the connection is not valid (%v): enter the whole seed, which starts with SU", cause),
		Cause:       cause,
	}
}

func buildTLSOptions(tlsCfg *entities.TlsConfig) ([]nats.Option, error) {
	tlsConfig, hasTLS, err := buildTLSConfig(tlsCfg)
	if err != nil {
		return nil, err
	}

	var opts []nats.Option
	if hasTLS {
		opts = append(opts, nats.Secure(tlsConfig))
	}
	if tlsCfg != nil && tlsCfg.TlsFirst {
		opts = append(opts, nats.TLSHandshakeFirst())
	}
	return opts, nil
}

// buildTLSConfig builds the client TLS config and reports whether the connection sets any TLS material.
func buildTLSConfig(tlsCfg *entities.TlsConfig) (*tls.Config, bool, error) {
	tlsConfig := &tls.Config{} //nolint:gosec // user-controlled skip_verify is intentional
	if tlsCfg == nil {
		return tlsConfig, false, nil
	}
	hasTLS := false

	if tlsCfg.CaCert != nil && *tlsCfg.CaCert != "" {
		pool := x509.NewCertPool()
		if !pool.AppendCertsFromPEM([]byte(*tlsCfg.CaCert)) {
			return nil, false, &errs.NATSValidationError{
				Description: "the TLS CA certificate of the connection is not valid: enter one or more certificates in PEM form",
			}
		}
		tlsConfig.RootCAs = pool
		hasTLS = true
	}

	if tlsCfg.ClientCert != nil && tlsCfg.ClientKey != nil &&
		*tlsCfg.ClientCert != "" && *tlsCfg.ClientKey != "" {
		cert, err := tlsutils.LoadFromBytes([]byte(*tlsCfg.ClientCert), []byte(*tlsCfg.ClientKey), "")
		if err != nil {
			return nil, false, &errs.NATSValidationError{
				Description: fmt.Sprintf("the TLS client certificate and key of the connection do not load (%v): "+
					"enter both in PEM form, the key without a passphrase", err),
				Cause: err,
			}
		}
		tlsConfig.Certificates = []tls.Certificate{*cert}
		hasTLS = true
	}

	if tlsCfg.SkipVerify {
		tlsConfig.InsecureSkipVerify = true
		hasTLS = true
	}

	return tlsConfig, hasTLS, nil
}

func buildConnectionOptions(connCfg *entities.ConnectionConfig) []nats.Option {
	if connCfg == nil {
		return nil
	}

	var opts []nats.Option

	if connCfg.ConnectTimeout != nil {
		opts = append(opts, nats.Timeout(*connCfg.ConnectTimeout))
	}
	if connCfg.ConnectionName != nil && *connCfg.ConnectionName != "" {
		opts = append(opts, nats.Name(*connCfg.ConnectionName))
	}
	if connCfg.InboxPrefix != nil && *connCfg.InboxPrefix != "" {
		opts = append(opts, nats.CustomInboxPrefix(*connCfg.InboxPrefix))
	}
	if connCfg.NoEcho {
		opts = append(opts, nats.NoEcho())
	}
	if connCfg.NoRandomize {
		opts = append(opts, nats.DontRandomize())
	}
	if connCfg.IgnoreDiscoveredServers {
		opts = append(opts, nats.IgnoreDiscoveredServers())
	}

	return opts
}

func buildReconnectOptions(reconnCfg *entities.ReconnectConfig) []nats.Option {
	if reconnCfg == nil {
		return nil
	}

	var opts []nats.Option

	if reconnCfg.MaxReconnects != nil {
		opts = append(opts, nats.MaxReconnects(int(*reconnCfg.MaxReconnects)))
	}
	if reconnCfg.ReconnectWait != nil {
		opts = append(opts, nats.ReconnectWait(*reconnCfg.ReconnectWait))
	}
	if reconnCfg.ReconnectBufSize != nil {
		opts = append(opts, nats.ReconnectBufSize(int(*reconnCfg.ReconnectBufSize)))
	}
	if reconnCfg.RetryOnFailedConnect {
		opts = append(opts, nats.RetryOnFailedConnect(true))
	}

	return opts
}

func buildPingOptions(pingCfg *entities.PingConfig) []nats.Option {
	if pingCfg == nil {
		return nil
	}

	var opts []nats.Option

	if pingCfg.PingInterval != nil {
		opts = append(opts, nats.PingInterval(*pingCfg.PingInterval))
	}
	if pingCfg.MaxPingsOutstanding != nil {
		opts = append(opts, nats.MaxPingsOutstanding(int(*pingCfg.MaxPingsOutstanding)))
	}

	return opts
}
