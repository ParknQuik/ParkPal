# Applying config never executes migrations. Execute after review, before promotion.
resource "google_cloud_run_v2_job" "migrate" {
  name                = "parkpal-seed-migrate"
  location            = local.region
  deletion_protection = true
  template {
    task_count  = 1
    parallelism = 1
    template {
      service_account = google_service_account.seed["migrate"].email
      max_retries     = 0
      timeout         = "600s"
      volumes {
        name = "cloudsql"
        cloud_sql_instance { instances = [google_sql_database_instance.seed.connection_name] }
      }
      containers {
        image   = var.image
        command = ["node"]
        args    = ["scripts/migrate-databases.js", "--app-only"]
        resources { limits = { cpu = "1", memory = "512Mi" } }
        volume_mounts {
          name       = "cloudsql"
          mount_path = "/cloudsql"
        }
        env {
          name = "DATABASE_URL"
          value_source {
            secret_key_ref {
              secret  = "parkpal-seed-migration-database-url"
              version = var.secret_versions["parkpal-seed-migration-database-url"]
            }
          }
        }
        env {
          name  = "CLOUD_SQL_CONNECTION_NAME"
          value = google_sql_database_instance.seed.connection_name
        }
        env {
          name  = "CLOUD_SQL_DATABASE_NAME"
          value = google_sql_database.seed.name
        }
      }
    }
  }
  depends_on = [google_secret_manager_secret_iam_member.runtime, google_project_iam_member.sql_client]
}
