# Database Design

## Database Layer

MongoDB connection and persistence code is located in:

- `backend/database/mongo_db.py`
- `backend/database/init_db.py`
- `backend/api/mongo_trading_db.py`

In addition to users, funds, fund transactions, orders, holdings and positions, the application stores user-scoped `price_alerts`. Alert documents retain target, direction, lifecycle status, trigger price/time, provider timestamp and read state. An active-alert partial unique index prevents duplicate active alerts for one account/symbol/direction/target tuple. Indexes are initialized by `initialize_database()`; no relational migration is required.

The local development setup has used MongoDB at `127.0.0.1:27017`.

## Configuration

Use local environment variables for database connection settings. Never commit `.env` files, database dumps, credentials, or private user records.

## Schema Documentation

Verify collection names, document fields, indexes, and relationships against the current database code before documenting them as definitive.

## Production Considerations

Review validation, indexes, access controls, backup and recovery, connection failures, and data consistency before production deployment.
