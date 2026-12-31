# ParkPal

ParkPal helps drivers find nearby parking and reserve spaces offered by hosts. Commercial facility previews provide wayfinding and, when supported, parking-search guidance. See [parking products](docs/product.md#parking-product-distinctions) for the evidence and actions each type supports.

## Applications

The Express API in `backend/` serves both clients under `/api/v1`. Prisma persists application records in PostgreSQL. Redis supports request limiting and caching. The React web app in `frontend/web/` runs with Vite. The Expo development client in `frontend/mobile/` runs React Native on iOS and Android. The backend's product knowledge service uses a separate pgvector database; the agent knowledge router uses a local SQLite index.

## Task starting points

- [Product and mobile behavior](docs/product.md#parking-product-distinctions)
- [Local setup](docs/development.md#local-development-setup), [tests](docs/development.md#tests), and [two-phone demo](docs/development.md#two-phone-mobile-demo)
- [Deployment](docs/operations.md#deployment-and-promotion), [health](docs/operations.md#health-and-serving-revision), and [rollback](docs/operations.md#rollback)
- [Dated current work and acceptance](docs/current-state.md#current-project-status)
- [Agent startup](AGENTS.md#startup), [selective retrieval](docs/knowledge.md#selective-retrieval), and [task handoffs](docs/knowledge.md#plan-and-task-handoff)
