locals {
  project = "parkpal-474417"
  region  = "asia-southeast1"
}
resource "google_project_service" "seed" {
  for_each           = toset(["compute.googleapis.com", "sqladmin.googleapis.com", "run.googleapis.com", "cloudscheduler.googleapis.com", "secretmanager.googleapis.com", "storage.googleapis.com", "iam.googleapis.com", "iamcredentials.googleapis.com", "artifactregistry.googleapis.com"])
  project            = local.project
  service            = each.key
  disable_on_destroy = false
}
resource "google_compute_network" "seed" {
  name                    = "parkpal-seed-vpc"
  auto_create_subnetworks = false
  depends_on              = [google_project_service.seed]
}
resource "google_compute_subnetwork" "run" {
  name                     = "parkpal-seed-run"
  region                   = local.region
  network                  = google_compute_network.seed.id
  ip_cidr_range            = "10.42.0.0/24"
  private_ip_google_access = true
}
resource "google_compute_address" "egress" {
  name       = "parkpal-seed-egress"
  region     = local.region
  depends_on = [google_project_service.seed]
}
resource "google_compute_router" "seed" {
  name    = "parkpal-seed-router"
  region  = local.region
  network = google_compute_network.seed.id
}
resource "google_compute_router_nat" "seed" {
  name                               = "parkpal-seed-nat"
  router                             = google_compute_router.seed.name
  region                             = local.region
  nat_ip_allocate_option             = "MANUAL_ONLY"
  nat_ips                            = [google_compute_address.egress.self_link]
  source_subnetwork_ip_ranges_to_nat = "LIST_OF_SUBNETWORKS"
  subnetwork {
    name                    = google_compute_subnetwork.run.id
    source_ip_ranges_to_nat = ["ALL_IP_RANGES"]
  }
}
resource "google_sql_database_instance" "seed" {
  name                = var.sql_instance
  region              = local.region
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
      location                       = local.region
      point_in_time_recovery_enabled = true
      transaction_log_retention_days = 7
      backup_retention_settings {
        retained_backups = 7
        retention_unit   = "COUNT"
      }
    }
  }
  lifecycle { prevent_destroy = true }
  depends_on = [google_project_service.seed]
}
resource "google_sql_database" "seed" {
  name     = "parkpal_seed"
  instance = google_sql_database_instance.seed.name
  lifecycle { prevent_destroy = true }
}
resource "google_storage_bucket" "seed" {
  for_each                    = { photos = var.photo_bucket, extracts = var.extract_bucket }
  name                        = each.value
  location                    = local.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false
  lifecycle {
    prevent_destroy = true
    precondition {
      condition     = var.photo_bucket != var.extract_bucket
      error_message = "Photo and extract buckets must be separate."
    }
  }
  depends_on = [google_project_service.seed]
}
resource "google_service_account" "seed" {
  for_each     = toset(["api", "worker", "migrate", "scheduler"])
  account_id   = "parkpal-seed-${each.key}"
  display_name = "ParkPal seed ${each.key}"
  depends_on   = [google_project_service.seed]
}
resource "google_project_iam_member" "sql_client" {
  for_each = toset(["api", "worker", "migrate"])
  project  = local.project
  role     = "roles/cloudsql.client"
  member   = "serviceAccount:${google_service_account.seed[each.key].email}"
}
resource "google_storage_bucket_iam_member" "photos" {
  bucket = google_storage_bucket.seed["photos"].name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${google_service_account.seed["api"].email}"
}
resource "google_storage_bucket_iam_member" "extracts" {
  bucket = google_storage_bucket.seed["extracts"].name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.seed["worker"].email}"
}
resource "google_service_account_iam_member" "sign_blob" {
  service_account_id = google_service_account.seed["api"].name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${google_service_account.seed["api"].email}"
}
