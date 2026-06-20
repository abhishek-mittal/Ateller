package store

import (
	"context"
	"fmt"

	"github.com/redis/go-redis/v9"
)

// NewValkeyClient creates a go-redis client against the given Valkey
// connection string (Valkey speaks the Redis protocol).
func NewValkeyClient(ctx context.Context, valkeyURL string) (*redis.Client, error) {
	if valkeyURL == "" {
		return nil, fmt.Errorf("valkey url is empty")
	}

	opts, err := redis.ParseURL(valkeyURL)
	if err != nil {
		return nil, fmt.Errorf("parse valkey url: %w", err)
	}

	client := redis.NewClient(opts)

	if err := client.Ping(ctx).Err(); err != nil {
		_ = client.Close()
		return nil, fmt.Errorf("ping valkey: %w", err)
	}

	return client, nil
}
