// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package micro

import (
	"context"
	"errors"
	"log/slog"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
	slogx "github.com/altessa-s/go-slogx"
	microsvc "github.com/dmit-4884/natscope/internal/services/micro"
	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
)

const (
	infoSubject  = "$SRV.INFO"
	statsSubject = "$SRV.STATS"
)

var _ microsvc.Service = (*Service)(nil)

// Service implements microsvc.Service.
type Service struct {
	clients  natssvc.ClientAs[natsclient.ServiceDiscoverer]
	registry protosvc.Registry
	logger   *slog.Logger
}

// New creates a discovery service.
func New(clients natssvc.ClientAs[natsclient.ServiceDiscoverer], registry protosvc.Registry) *Service {
	return &Service{
		clients:  clients,
		registry: registry,
		logger:   slog.Default().With(slogx.Module("service:micro")),
	}
}

// ListServices lists the running services with the user's access to their info and stats.
func (s *Service) ListServices(ctx context.Context, connectionID string, skipStats bool) (*entities.MicroDiscovery, error) {
	client, err := s.clients(ctx, connectionID)
	if err != nil {
		return nil, coreerrs.WrapOperation(err, "discover services")
	}
	infos, err := client.MicroInfo(ctx)
	infoAccess, err := accessOf(infoSubject, err)
	if err != nil {
		return nil, coreerrs.WrapOperation(err, "discover services")
	}
	result := &entities.MicroDiscovery{InfoAccess: infoAccess}
	if infoAccess.Status == entities.AccessDenied {
		return result, nil
	}

	var stats []entities.MicroReport
	if !skipStats {
		stats, err = client.MicroStats(ctx)
		statsAccess, accessErr := accessOf(statsSubject, err)
		if accessErr != nil {
			s.logger.WarnContext(ctx, "failed to read service statistics", slogx.Error(accessErr))
			statsAccess = entities.AccessCheck{Status: entities.AccessUnspecified, Operation: errs.PermissionOperationPublish, Subject: statsSubject}
		}
		result.StatsAccess = &statsAccess
	}
	result.Services = groupServices(infos, stats)
	if len(result.Services) > 0 {
		s.loadMethodIndex(ctx).annotate(result.Services)
	}
	return result, nil
}

func accessOf(subject string, err error) (entities.AccessCheck, error) {
	if permErr, ok := errors.AsType[*errs.NATSPermissionError](err); ok {
		return entities.DeniedAccess(permErr.Operation, permErr.Subject), nil
	}
	if err != nil {
		return entities.AccessCheck{}, err
	}
	return entities.AccessCheck{Status: entities.AccessAllowed, Operation: errs.PermissionOperationPublish, Subject: subject}, nil
}
