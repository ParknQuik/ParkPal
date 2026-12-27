mock_provider "google" {
  mock_resource "google_service_account" {
    defaults = {
      name  = "projects/parkpal-474417/serviceAccounts/parkpal-seed-api@parkpal-474417.iam.gserviceaccount.com"
      email = "parkpal-seed-api@parkpal-474417.iam.gserviceaccount.com"
    }
  }
  mock_resource "google_compute_address" {
    defaults = { address = "203.0.113.10" }
  }
}
variables {
  # Copy to ignored seed.auto.tfvars; use real metadata, never secret values.
  image                   = "gcr.io/parkpal-474417/parkpal-backend@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  sql_instance            = "parkpal-seed-db"
  photo_bucket            = "parkpal-seed-test-photos"
  extract_bucket          = "parkpal-seed-test-extracts"
  frontend_url            = "https://seed.example.com"
  cors_allowed_origins    = "https://seed.example.com"
  api_traffic             = [{ revision = "parkpal-backend-dev-00046-gfh", percent = 100 }]
  worker_traffic          = [] # First creation only; pin the current revision on later plans.
  scheduler_paused        = true
  release_checks_approved = false
  places_secret_version   = ""
  verified_egress_ipv4    = ""
  secret_versions = {
    parkpal-seed-api-database-url         = "1"
    parkpal-seed-worker-database-url      = "1"
    parkpal-seed-migration-database-url   = "1"
    parkpal-seed-jwt-secret               = "1"
    parkpal-seed-admin-mfa-encryption-key = "1"
    parkpal-seed-qr-secret                = "1"
    parkpal-seed-redis-url                = "1"
    parkpal-seed-paymongo-secret-key      = "1"
    parkpal-seed-paymongo-public-key      = "1"
    parkpal-seed-paymongo-webhook-secret  = "1"
    parkpal-seed-resend-api-key           = "1"
    parkpal-seed-google-maps-api-key      = "1"
    parkpal-seed-invited-emails           = "1"
  }
}
run "safe_seed_plan" {
  command = plan
  assert {
    condition     = alltrue([for job in google_cloud_scheduler_job.seed : job.paused])
    error_message = "All schedules must start paused."
  }
  assert {
    condition     = !contains(keys(local.api_secrets), "REDIS_CA")
    error_message = "A custom Redis CA must remain optional."
  }
  assert {
    condition     = !contains(keys(local.api_secrets), "GOOGLE_PLACES_API_KEY")
    error_message = "Places must not be bound before hosted verification."
  }
  assert {
    condition     = google_sql_database_instance.seed.settings[0].backup_configuration[0].point_in_time_recovery_enabled && google_sql_database_instance.seed.settings[0].deletion_protection_enabled
    error_message = "SQL must preserve PITR and deletion protection."
  }
  assert {
    condition     = google_cloud_run_v2_service.seed["worker"].ingress == "INGRESS_TRAFFIC_INTERNAL_ONLY"
    error_message = "Worker must stay private."
  }
}
run "reject_unapproved_scheduler" {
  command = plan
  variables { scheduler_paused = false }
  expect_failures = [google_cloud_run_v2_service.seed]
}
run "reject_places_without_egress" {
  command = plan
  variables { places_secret_version = "1" }
  expect_failures = [google_secret_manager_secret_iam_member.runtime]
}
run "reject_mutable_image" {
  command = plan
  variables { image = "gcr.io/parkpal-474417/parkpal-backend:latest" }
  expect_failures = [var.image]
}
run "reject_bad_traffic" {
  command = plan
  variables { api_traffic = [{ revision = "parkpal-backend-dev-00046-gfh", percent = 50 }] }
  expect_failures = [var.api_traffic]
}
