variable "image" {
  description = "Reviewed, immutable API/worker image produced by deploy-backend."
  type        = string
  validation {
    condition     = can(regex("^gcr.io/parkpal-474417/parkpal-backend@sha256:[0-9a-f]{64}$", var.image))
    error_message = "Use the seed backend's sha256 image digest."
  }
}
variable "sql_instance" { type = string }
variable "photo_bucket" { type = string }
variable "extract_bucket" { type = string }
variable "frontend_url" { type = string }
variable "cors_allowed_origins" { type = string }
variable "oauth_client_ids" {
  type    = map(string)
  default = {}
  validation {
    condition     = alltrue([for k in keys(var.oauth_client_ids) : contains(["GOOGLE_CLIENT_ID", "GOOGLE_WEB_CLIENT_ID", "APPLE_WEB_CLIENT_ID", "FACEBOOK_APP_ID"], k)])
    error_message = "Only OAuth client IDs belong here; never secret values."
  }
}
variable "secret_versions" {
  description = "Existing secret names to numbered versions; values never enter state."
  type        = map(string)
  validation {
    condition     = alltrue([for v in values(var.secret_versions) : can(regex("^[1-9][0-9]*$", v))])
    error_message = "Pin every secret to a numeric version."
  }
}
variable "places_secret_version" {
  type    = string
  default = ""
  validation {
    condition     = var.places_secret_version == "" || can(regex("^[1-9][0-9]*$", var.places_secret_version))
    error_message = "Places must be unbound or a numbered version."
  }
}
variable "verified_egress_ipv4" {
  description = "Actual hosted API egress observed before enabling Places."
  type        = string
  default     = ""
}
variable "api_traffic" {
  description = "Explicit existing revisions and percentages, with optional candidate tags. Never LATEST."
  type        = list(object({ revision = string, percent = number, tag = optional(string) }))
  validation {
    condition     = length(var.api_traffic) > 0 && sum([for t in var.api_traffic : t.percent]) == 100 && alltrue([for t in var.api_traffic : t.percent >= 0 && t.percent <= 100 && startswith(t.revision, "parkpal-backend-dev-")])
    error_message = "Pin API traffic to named revisions totaling 100 percent."
  }
}
variable "worker_traffic" {
  description = "Empty only for first creation while Scheduler is paused; otherwise pin revisions."
  type        = list(object({ revision = string, percent = number, tag = optional(string) }))
  default     = []
  validation {
    condition     = length(var.worker_traffic) == 0 || (sum([for t in var.worker_traffic : t.percent]) == 100 && alltrue([for t in var.worker_traffic : t.percent >= 0 && t.percent <= 100 && startswith(t.revision, "parkpal-backend-dev-worker-")]))
    error_message = "Worker traffic must total 100 percent on explicit revisions."
  }
}
variable "scheduler_paused" {
  type    = bool
  default = true
}
variable "release_checks_approved" {
  description = "Operator attestation: egress, payment sandbox, PITR, alerts and <= USD20/month projection passed."
  type        = bool
  default     = false
}
