# Dedicated PostgreSQL server for one MyHRMSAdmin organisation (Google Cloud SQL).
# Prerequisites: GCP credentials and an existing project.
terraform {
  required_providers {
    google = { source = "hashicorp/google", version = "~> 6.0" }
  }
}

variable "name" { type = string }
variable "project" { type = string }
variable "region" { type = string }
variable "db_name" { type = string }
variable "admin_user" { type = string }
variable "admin_password" {
  type      = string
  sensitive = true
}

provider "google" {
  project = var.project
  region  = var.region
}

resource "google_sql_database_instance" "tenant" {
  name             = var.name
  database_version = "POSTGRES_17"
  region           = var.region
  settings {
    tier = "db-f1-micro"
    ip_configuration {
      ipv4_enabled = true
    }
  }
  deletion_protection = true
}

resource "google_sql_database" "tenant" {
  name     = var.db_name
  instance = google_sql_database_instance.tenant.name
}

resource "google_sql_user" "admin" {
  name     = var.admin_user
  instance = google_sql_database_instance.tenant.name
  password = var.admin_password
}

output "host" { value = google_sql_database_instance.tenant.public_ip_address }
output "port" { value = 5432 }
output "username" { value = var.admin_user }
output "password" {
  value     = var.admin_password
  sensitive = true
}
