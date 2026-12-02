# Vaani Studio Infrastructure

## Port Allocation (Host -> Container)

| Service | Container | Host Port | Container Port | Notes |
| --- | --- | --- | --- | --- |
| PostgreSQL 16 | `vaani-postgres` | `5440` | `5432` | DB `vaani`, user `vaani` |
| Redis 7 | `vaani-redis` | `6389` | `6379` | AOF persistence enabled |
| MinIO S3 API | `vaani-minio` | `9100` | `9000` | Private bucket `vaani-storage` |
| MinIO Console | `vaani-minio` | `9101` | `9001` | Admin UI |
| `apps/api` | local node | `4100` | - | REST API |
| `apps/web` | local vite | `5173` | - | Studio UI |
| `services/inference` | local python | `8100` | - | FastAPI Kokoro + Engine B |

## Common Commands

```sh
docker compose up -d
docker compose ps
docker compose logs -f vaani-minio minio-init
```
