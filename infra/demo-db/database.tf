resource "google_sql_database_instance" "demo" {
  name                = "parkpal-demo-db"
  region              = "asia-southeast1"
  database_version    = "POSTGRES_16"
  deletion_protection = true
  settings {
    edition                     = "ENTERPRISE"
    tier                        = "db-f1-micro"
    availability_type           = "ZONAL"
    disk_type                   = "PD_SSD"
    disk_size                   = 10
    disk_autoresize             = false
    deletion_protection_enabled = true
    connector_enforcement       = "REQUIRED"
    ip_configuration { ipv4_enabled = true }
    backup_configuration {
      enabled                        = true
      start_time                     = "04:00"
      location                       = "asia-southeast1"
      point_in_time_recovery_enabled = true
      transaction_log_retention_days = 7
      backup_retention_settings {
        retained_backups = 7
        retention_unit   = "COUNT"
      }
    }
  }
  lifecycle { prevent_destroy = true }
}
resource "google_sql_database" "demo" {
  name     = "parkpal_demo"
  instance = google_sql_database_instance.demo.name
  lifecycle { prevent_destroy = true }
}
