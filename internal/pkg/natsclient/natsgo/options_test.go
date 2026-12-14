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
	"testing"
	"time"

	"github.com/nats-io/nats-server/v2/server"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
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
		require.ErrorContains(t, dial(client.leafPEM), "certificate")
	})
}
