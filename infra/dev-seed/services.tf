locals {
  api_secrets = merge({
    DATABASE_URL             = "parkpal-seed-api-database-url"
    JWT_SECRET               = "parkpal-seed-jwt-secret"
    ADMIN_MFA_ENCRYPTION_KEY = "parkpal-seed-admin-mfa-encryption-key"
    QR_SECRET                = "parkpal-seed-qr-secret"
    REDIS_URL                = "parkpal-seed-redis-url"
    PAYMONGO_SECRET_KEY      = "parkpal-seed-paymongo-secret-key"
    PAYMONGO_PUBLIC_KEY      = "parkpal-seed-paymongo-public-key"
    PAYMONGO_WEBHOOK_SECRET  = "parkpal-seed-paymongo-webhook-secret"
    RESEND_API_KEY           = "parkpal-seed-resend-api-key"
    GOOGLE_MAPS_API_KEY      = "parkpal-seed-google-maps-api-key"
    SEED_INVITED_EMAILS      = "parkpal-seed-invited-emails"
    }, contains(keys(var.secret_versions), "parkpal-seed-redis-ca") ? { REDIS_CA = "parkpal-seed-redis-ca" } : {},
    lookup(var.oauth_client_ids, "FACEBOOK_APP_ID", "") != "" ? { FACEBOOK_APP_SECRET = "parkpal-seed-facebook-app-secret" } : {},
  var.places_secret_version != "" ? { GOOGLE_PLACES_API_KEY = "google-places-api-key" } : {})
  worker_secrets = {
    DATABASE_URL        = "parkpal-seed-worker-database-url"
    PAYMONGO_SECRET_KEY = "parkpal-seed-paymongo-secret-key"
  }
  versions = merge(var.secret_versions, var.places_secret_version != "" ? { google-places-api-key = var.places_secret_version } : {})
  access = merge(
    { for env, name in local.api_secrets : "api/${env}" => { account = "api", secret = name } },
    { for env, name in local.worker_secrets : "worker/${env}" => { account = "worker", secret = name } },
    { "migrate/DATABASE_URL" = { account = "migrate", secret = "parkpal-seed-migration-database-url" } }
  )
  common_env = {
    NODE_ENV                  = "production"
    APP_ENV                   = "development"
    USE_SECRET_MANAGER        = "false"
    KNOWLEDGE_ENABLED         = "false"
    ENABLE_IN_PROCESS_CRON    = "false"
    PAYMONGO_MODE             = "test"
    CLOUD_SQL_CONNECTION_NAME = google_sql_database_instance.seed.connection_name
    CLOUD_SQL_DATABASE_NAME   = google_sql_database.seed.name
  }
  environments = {
    api = merge(local.common_env, var.oauth_client_ids, {
      SEED_INVITE_ONLY     = "true"
      FRONTEND_URL         = var.frontend_url
      CORS_ALLOWED_ORIGINS = var.cors_allowed_origins
      GCS_BUCKET_NAME      = var.photo_bucket
      GCP_PROJECT_ID       = local.project
    })
    worker = merge(local.common_env, {
      WORKER_SCHEDULER_JOB_PREFIX = "parkpal-seed"
      PARKING_EXTRACT_DIRECTORY   = "/mnt/parking-extracts"
    })
  }
}
resource "google_secret_manager_secret_iam_member" "runtime" {
  for_each  = local.access
  project   = local.project
  secret_id = each.value.secret
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.seed[each.value.account].email}"
  lifecycle {
    precondition {
      condition     = each.value.secret != "google-places-api-key" || (var.verified_egress_ipv4 != "" && var.verified_egress_ipv4 == google_compute_address.egress.address)
      error_message = "Verify actual hosted egress before granting Places access."
    }
  }
}
resource "google_cloud_run_v2_service" "seed" {
  for_each             = { api = "parkpal-backend-dev", worker = "parkpal-backend-dev-worker" }
  name                 = each.value
  location             = local.region
  deletion_protection  = true
  invoker_iam_disabled = false
  ingress              = each.key == "api" ? "INGRESS_TRAFFIC_ALL" : "INGRESS_TRAFFIC_INTERNAL_ONLY"
  scaling {
    min_instance_count = 0
    max_instance_count = 1
  }
  template {
    service_account                  = google_service_account.seed[each.key].email
    execution_environment            = "EXECUTION_ENVIRONMENT_GEN2"
    timeout                          = "300s"
    max_instance_request_concurrency = each.key == "api" ? 20 : 1
    scaling {
      min_instance_count = 0
      max_instance_count = 1
    }
    dynamic "vpc_access" {
      for_each = each.key == "api" ? [1] : []
      content {
        egress = "ALL_TRAFFIC"
        network_interfaces {
          network    = google_compute_network.seed.name
          subnetwork = google_compute_subnetwork.run.name
        }
      }
    }
    volumes {
      name = "cloudsql"
      cloud_sql_instance { instances = [google_sql_database_instance.seed.connection_name] }
    }
    dynamic "volumes" {
      for_each = each.key == "worker" ? [1] : []
      content {
        name = "parking-extracts"
        gcs {
          bucket    = google_storage_bucket.seed["extracts"].name
          read_only = true
        }
      }
    }
    containers {
      image   = var.image
      command = each.key == "worker" ? ["dumb-init"] : null
      args    = each.key == "worker" ? ["--", "node", "worker.js"] : null
      ports { container_port = 8080 }
      resources {
        limits            = { cpu = "1", memory = "512Mi" }
        cpu_idle          = true
        startup_cpu_boost = false
      }
      startup_probe {
        http_get { path = "/health/ready" }
        period_seconds    = 5
        timeout_seconds   = 4
        failure_threshold = 20
      }
      volume_mounts {
        name       = "cloudsql"
        mount_path = "/cloudsql"
      }
      dynamic "volume_mounts" {
        for_each = each.key == "worker" ? [1] : []
        content {
          name       = "parking-extracts"
          mount_path = "/mnt/parking-extracts"
        }
      }
      dynamic "env" {
        for_each = local.environments[each.key]
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = each.key == "api" ? local.api_secrets : local.worker_secrets
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = env.value
              version = local.versions[env.value]
            }
          }
        }
      }
    }
  }
  dynamic "traffic" {
    for_each = each.key == "api" ? var.api_traffic : var.worker_traffic
    content {
      type     = "TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION"
      revision = traffic.value.revision
      percent  = traffic.value.percent
      tag      = traffic.value.tag
    }
  }
  lifecycle {
    prevent_destroy = true
    precondition {
      condition     = var.scheduler_paused || (var.release_checks_approved && length(var.worker_traffic) > 0)
      error_message = "Scheduler requires release evidence and an explicit worker revision."
    }
    precondition {
      condition     = contains(split(",", var.cors_allowed_origins), var.frontend_url) && alltrue([for origin in split(",", var.cors_allowed_origins) : can(regex("^https://[a-zA-Z0-9.-]+(:[0-9]+)?$", origin))])
      error_message = "CORS requires exact HTTPS origins including frontend_url."
    }
  }
  depends_on = [google_secret_manager_secret_iam_member.runtime, google_project_iam_member.sql_client, google_storage_bucket_iam_member.photos, google_storage_bucket_iam_member.extracts, google_compute_router_nat.seed]
}
resource "google_cloud_run_v2_service_iam_member" "api_public" {
  project  = local.project
  location = local.region
  name     = google_cloud_run_v2_service.seed["api"].name
  role     = "roles/run.invoker"
  member   = "allUsers"
}
# Authoritative worker policy removes any previously public invocation access.
resource "google_cloud_run_v2_service_iam_policy" "worker" {
  project     = local.project
  location    = local.region
  name        = google_cloud_run_v2_service.seed["worker"].name
  policy_data = jsonencode({ bindings = [{ role = "roles/run.invoker", members = ["serviceAccount:${google_service_account.seed["scheduler"].email}"] }] })
}
resource "google_cloud_scheduler_job" "seed" {
  for_each         = { booking = "*/5 * * * *", hourly = "5 * * * *", maintenance = "*/15 2-3 * * *" }
  name             = "parkpal-seed-${each.key}"
  region           = local.region
  schedule         = each.value
  time_zone        = "Etc/UTC"
  paused           = var.scheduler_paused
  attempt_deadline = "240s"
  retry_config {
    retry_count          = 2
    max_retry_duration   = "180s"
    min_backoff_duration = "15s"
    max_backoff_duration = "60s"
  }
  http_target {
    uri         = "${google_cloud_run_v2_service.seed["worker"].uri}/jobs/${each.key}"
    http_method = "POST"
    oidc_token {
      service_account_email = google_service_account.seed["scheduler"].email
      audience              = google_cloud_run_v2_service.seed["worker"].uri
    }
  }
  depends_on = [google_cloud_run_v2_service_iam_policy.worker]
}
output "egress_ipv4" { value = google_compute_address.egress.address }
output "api_uri" { value = google_cloud_run_v2_service.seed["api"].uri }
output "worker_uri" { value = google_cloud_run_v2_service.seed["worker"].uri }
output "latest_revisions" { value = { for k, v in google_cloud_run_v2_service.seed : k => v.latest_created_revision } }
