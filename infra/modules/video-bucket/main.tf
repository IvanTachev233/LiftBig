# The private bucket for users' set videos (ADR 0040), and the API's right to
# sign links to it as itself. Never the public demo media bucket (ADR 0026).

locals {
  # Everyone who can reach the bucket. The policy below is authoritative, an
  # exception to ADR 0024's additive-only rule made in ADR 0030: a new bucket
  # lets every project Viewer read its objects, and an added grant can't take
  # that away. A grant made anywhere else is removed by the next apply, so
  # every grant belongs here.
  bindings = {
    # The one default binding that has to stay: without it the project's owner
    # can't read or change the bucket's settings, and their plans fail with
    # 403. It has no storage.objects.get, so it can't open a video.
    "roles/storage.legacyBucketOwner" = ["projectOwner:${var.project_id}"]

    # The API starts uploads, checks that a file arrived, signs playback links
    # and deletes files. A link can do no more than the identity that signed it.
    "roles/storage.objectUser" = ["serviceAccount:${var.api_runtime_sa_email}"]
  }
}

resource "google_storage_bucket" "this" {
  project                     = var.project_id
  name                        = var.name
  location                    = var.location
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  # A deleted video can be recovered for 7 days, as the privacy policy says.
  soft_delete_policy {
    retention_duration_seconds = 604800
  }

  # These are users' only copies: the phone deletes its own after the upload.
  lifecycle {
    prevent_destroy = true
  }
}

data "google_iam_policy" "this" {
  dynamic "binding" {
    for_each = local.bindings
    content {
      role    = binding.key
      members = binding.value
    }
  }
}

resource "google_storage_bucket_iam_policy" "this" {
  bucket      = google_storage_bucket.this.name
  policy_data = data.google_iam_policy.this.policy_data
}

# The API has no key file: Google signs its links through the IAM API, which
# takes this role on its own identity (as in ADR 0032).
resource "google_service_account_iam_member" "api_signs_as_itself" {
  service_account_id = var.api_runtime_sa_name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${var.api_runtime_sa_email}"
}
