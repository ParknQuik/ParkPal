terraform {
  required_version = "~> 1.13.9"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 7.18.0"
    }
  }
  backend "gcs" {}
}
provider "google" {
  project = "parkpal-474417"
  region  = "asia-southeast1"
}
