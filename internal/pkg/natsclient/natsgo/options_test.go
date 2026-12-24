// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"strings"
	"testing"
	"time"

	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nkeys"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// clientEmail is the identity the server maps to a user under verify_and_map.
const clientEmail = "client@natscope.test"

// chainedClientCert is an RSA client certificate issued by an EC intermediate of the test CA.
type chainedClientCert struct {
	leafDER, intermediateDER []byte
	leafPEM, chainPEM        string
	keyPEM                   string
}

// newChainedClientCert issues an EC intermediate under ca and an RSA client leaf under the intermediate.
func newChainedClientCert(t *testing.T, ca *testCA) chainedClientCert {
	t.Helper()
	interKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	interTmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(10),
		Subject:               pkix.Name{CommonName: "natscope test intermediate"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(24 * time.Hour),
		IsCA:                  true,
		KeyUsage:              x509.KeyUsageCertSign,
		BasicConstraintsValid: true,
	}
	interDER, err := x509.CreateCertificate(rand.Reader, interTmpl, ca.cert, &interKey.PublicKey, ca.key)
	require.NoError(t, err)
	inter, err := x509.ParseCertificate(interDER)
	require.NoError(t, err)

	leafKey, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)
	leafTmpl := &x509.Certificate{
		SerialNumber:   big.NewInt(11),
		Subject:        pkix.Name{CommonName: "natscope chained client"},
		EmailAddresses: []string{clientEmail},
		NotBefore:      time.Now().Add(-time.Hour),
		NotAfter:       time.Now().Add(24 * time.Hour),
		KeyUsage:       x509.KeyUsageDigitalSignature,
		ExtKeyUsage:    []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
	}
	leafDER, err := x509.CreateCertificate(rand.Reader, leafTmpl, inter, &leafKey.PublicKey, interKey)
	require.NoError(t, err)

	leafPEM := string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: leafDER}))
	return chainedClientCert{
		leafDER:         leafDER,
		intermediateDER: interDER,
		leafPEM:         leafPEM,
		chainPEM:        leafPEM + string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: interDER})),
		keyPEM:          string(pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(leafKey)})),
	}
}

func TestBuildTLSConfig_ClientCertificateChainKeepsTheLeafFirst(t *testing.T) {
	t.Parallel()
	client := newChainedClientCert(t, newTestCA(t))

	cfg, hasTLS, err := buildTLSConfig(&entities.TlsConfig{ClientCert: &client.chainPEM, ClientKey: &client.keyPEM})

	require.NoError(t, err)
	assert.True(t, hasTLS)
	require.Len(t, cfg.Certificates, 1)
	cert := cfg.Certificates[0]
	require.Len(t, cert.Certificate, 2)
	assert.Equal(t, client.leafDER, cert.Certificate[0], "the leaf comes first")
	assert.Equal(t, client.intermediateDER, cert.Certificate[1], "the intermediate follows as the chain")
	assert.IsType(t, &rsa.PrivateKey{}, cert.PrivateKey)
}

func TestDial_MutualTLSWithAnIntermediateUnderVerifyAndMap(t *testing.T) {
	t.Parallel()
	ca := newTestCA(t)
	client := newChainedClientCert(t, ca)
	url := startTestServer(t, func(o *server.Options) {
		o.TLSConfig = &tls.Config{
			Certificates: []tls.Certificate{ca.serverCert(t, 24*time.Hour, "127.0.0.1")},
			ClientAuth:   tls.RequireAndVerifyClientCert,
			ClientCAs:    ca.pool(),
			MinVersion:   tls.VersionTLS12,
		}
		o.TLSTimeout = 2
		o.TLSVerify = true
		o.TLSMap = true
		o.Users = []*server.User{{Username: clientEmail}}
	})
	dial := func(certPEM string) error {
		conn, err := NewDialer().Dial(t.Context(), &entities.SavedConnection{
			URLs: []string{url},
			TLS:  &entities.TlsConfig{CaCert: &ca.pem, ClientCert: &certPEM, ClientKey: &client.keyPEM},
		})
		if err == nil {
			conn.Close()
		}
		return err
	}

	t.Run("the leaf with its intermediate connects as the mapped user", func(t *testing.T) {
		t.Parallel()
		require.NoError(t, dial(client.chainPEM))
	})

	t.Run("the leaf alone fails verification", func(t *testing.T) {
		t.Parallel()
		// TLS 1.3 judges the client after the handshake: the refusal arrives as an alert, or a write finds the link closed first.
		err := dial(client.leafPEM)
		require.Error(t, err)
		require.Regexp(t, "certificate|connection closed by remote after TLS handshake", err.Error())
	})
}

func TestDial_UnusableKeyMaterialIsNamed(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name  string
		saved entities.SavedConnection
		want  string
	}{
		{"nkey seed", entities.SavedConnection{Auth: &entities.AuthConfig{Method: entities.AuthMethodNKey, NkeySeed: new("SECRETSEED")}}, "NKey seed"},
		{"auth method", entities.SavedConnection{Auth: &entities.AuthConfig{Method: 99}}, "auth method 99"},
		{"credentials that are empty", entities.SavedConnection{Auth: &entities.AuthConfig{Method: entities.AuthMethodCredentials}}, "no user JWT"},
		{"credentials without a JWT", withCredentials(credsBlock("USER NKEY SEED", "SUSECRET")), "no user JWT"},
		{"credentials that are a lone seed", withCredentials("SUSECRET"), "no user JWT"},
		{"credentials without a seed", withCredentials(credsBlock("NATS USER JWT", "SECRET.SECRET.SECRET")), "no valid NKey seed"},
		{"credentials with a broken seed", withCredentials(credsBlock("NATS USER JWT", "a.b.c") + credsBlock("USER NKEY SEED", "SUSECRET")), "no valid NKey seed"},
		{"a seed without its JWT", entities.SavedConnection{Auth: &entities.AuthConfig{
			Method: entities.AuthMethodCredentials, NkeySeed: new("SUSECRET"),
		}}, "no user JWT"},
		{"a JWT without its seed", entities.SavedConnection{Auth: &entities.AuthConfig{
			Method: entities.AuthMethodCredentials, JWT: new("SECRET.SECRET.SECRET"),
		}}, "no valid NKey seed"},
		{"a JWT with a broken seed", entities.SavedConnection{Auth: &entities.AuthConfig{
			Method: entities.AuthMethodCredentials, JWT: new("a.b.c"), NkeySeed: new("SUSECRET"),
		}}, "no valid NKey seed"},
		{"CA certificate", entities.SavedConnection{TLS: &entities.TlsConfig{CaCert: new("SECRET")}}, "CA certificate"},
		{"client key", entities.SavedConnection{TLS: &entities.TlsConfig{ClientCert: new("x"), ClientKey: new("SECRET")}}, "client certificate and key"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			tt.saved.URLs = []string{"nats://127.0.0.1:1"}
			_, err := NewDialer().Dial(t.Context(), &tt.saved)
			require.ErrorIs(t, err, errs.ErrNATSInvalidArgument)
			assert.ErrorContains(t, err, tt.want)
			assert.NotContains(t, err.Error(), "SECRET")
		})
	}
}

func withCredentials(text string) entities.SavedConnection {
	return entities.SavedConnection{Auth: &entities.AuthConfig{Method: entities.AuthMethodCredentials, Credentials: &text}}
}

// credsBlock returns a part of a .creds file.
func credsBlock(title, content string) string {
	return "-----BEGIN " + title + "-----\n" + content + "\n------END " + title + "------\n\n"
}

func TestBuildAuthOptions_SignsInWithCredentials(t *testing.T) {
	t.Parallel()
	user, err := nkeys.CreateUser()
	require.NoError(t, err)
	seed, err := user.Seed()
	require.NoError(t, err)
	const token = "eyJ0eXAi.eyJqdGki.c2lnbmF0dXJl"
	creds := credsBlock("NATS USER JWT", token) + "*** IMPORTANT ***\n\n" + credsBlock("USER NKEY SEED", string(seed))

	tests := []struct {
		name string
		auth entities.AuthConfig
	}{
		{"a .creds file", entities.AuthConfig{Credentials: &creds}},
		{"a .creds file without its last line break", entities.AuthConfig{Credentials: new(strings.TrimSpace(creds))}},
		{"a .creds file with Windows line breaks", entities.AuthConfig{Credentials: new(strings.ReplaceAll(creds, "\n", "\r\n"))}},
		{"a JWT and its seed", entities.AuthConfig{JWT: new(token), NkeySeed: new(string(seed))}},
		{"a .creds file wins over the pair", entities.AuthConfig{Credentials: &creds, JWT: new("x"), NkeySeed: new("y")}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			tt.auth.Method = entities.AuthMethodCredentials

			opts, err := buildAuthOptions(&tt.auth)

			require.NoError(t, err)
			require.Len(t, opts, 1)
			var options nats.Options
			require.NoError(t, opts[0](&options))
			got, err := options.UserJWT()
			require.NoError(t, err)
			assert.Equal(t, token, got)
			signature, err := options.SignatureCB([]byte("nonce"))
			require.NoError(t, err)
			assert.NoError(t, user.Verify([]byte("nonce"), signature))
		})
	}
}
