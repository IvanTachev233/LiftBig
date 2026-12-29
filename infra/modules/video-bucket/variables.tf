variable "project_id" {
  description = "Google Cloud project."
  type        = string
}

variable "name" {
  description = "Bucket name. The API gets it as SET_VIDEO_BUCKET (liftbig-api/scripts/deploy.sh)."
  type        = string
}

variable "location" {
  description = "Bucket location. The privacy policy says uploaded videos are in Belgium (europe-west1)."
  type        = string
}

variable "api_runtime_sa_email" {
  description = "Email of the API's runtime identity."
  type        = string
}

variable "api_runtime_sa_name" {
  description = "Full resource name of the API's runtime identity."
  type        = string
}
