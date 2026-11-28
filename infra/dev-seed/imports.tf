# Existing API adoption is mandatory, never create a replacement service.
import {
  to = google_cloud_run_v2_service.seed["api"]
  id = "projects/parkpal-474417/locations/asia-southeast1/services/parkpal-backend-dev"
}

# Observed in parkpal-474417 before the first Singapore preview.
import {
  for_each = toset([
    "artifactregistry.googleapis.com", "iam.googleapis.com",
    "iamcredentials.googleapis.com", "run.googleapis.com",
    "secretmanager.googleapis.com", "sqladmin.googleapis.com", "storage.googleapis.com",
  ])
  to = google_project_service.seed[each.key]
  id = "parkpal-474417/${each.key}"
}

import {
  to = google_storage_bucket.seed["photos"]
  id = "parkpal-dev-photos"
}

import {
  to = google_cloud_run_v2_service_iam_member.api_public
  id = "projects/parkpal-474417/locations/asia-southeast1/services/parkpal-backend-dev roles/run.invoker allUsers"
}
