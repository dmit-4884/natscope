package natsgo

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

func TestCreateConsumer_RefusesATakenNameWithTheSameSettings(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	_, err := c.CreateStream(t.Context(), entities.StreamCreateRequest{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)

	request := entities.ConsumerCreateRequest{Name: "worker"}
	_, err = c.CreateConsumer(t.Context(), "S", request)
	require.NoError(t, err)
	_, err = c.CreateConsumer(t.Context(), "S", request)
	require.ErrorIs(t, err, errs.ErrConsumerExists)
}

func TestCreateConsumer_LetsTheServerNameAnEphemeralOne(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	_, err := c.CreateStream(t.Context(), entities.StreamCreateRequest{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)

	created, err := c.CreateConsumer(t.Context(), "S", entities.ConsumerCreateRequest{Ephemeral: true, InactiveThreshold: time.Minute})
	require.NoError(t, err)
	assert.NotEmpty(t, created.Name)
	assert.Empty(t, created.Config.Durable)

	_, err = c.CreateConsumer(t.Context(), "S", entities.ConsumerCreateRequest{})
	require.ErrorContains(t, err, "consumer name is required")
}

func TestUpdateConsumer_ChangesWhatNATSAllows(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	_, err := c.CreateStream(t.Context(), entities.StreamCreateRequest{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)
	_, err = c.CreateConsumer(t.Context(), "S", entities.ConsumerCreateRequest{Name: "push", DeliverSubject: "to.a", DeliverGroup: "g"})
	require.NoError(t, err)

	updated, err := c.UpdateConsumer(t.Context(), "S", "push", entities.ConsumerUpdateRequest{
		HeadersOnly: new(true), Replicas: new(1), DeliverSubject: new("to.b"), DeliverGroup: new(""),
	})
	require.NoError(t, err)
	assert.True(t, updated.Config.HeadersOnly)
	assert.Equal(t, 1, updated.Config.Replicas)
	assert.Equal(t, "to.b", updated.Config.DeliverSubject)
	assert.Empty(t, updated.Config.DeliverGroup)
}
