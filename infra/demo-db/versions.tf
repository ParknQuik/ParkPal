terraform {
  required_version = "~> 1.13.9"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 7.18.0"
    }
  }
  backend "gcs" {
    bucket = "parkpal-474417-dev-seed-state"
    prefix = "demo-db"
  }
}
provider "google" {
  project = "parkpal-474417"
  region  = "asia-southeast1"
}
