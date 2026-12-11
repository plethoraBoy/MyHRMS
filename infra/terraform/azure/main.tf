# Dedicated PostgreSQL server for one MyHRMSAdmin organisation (Azure Database for PostgreSQL).
# Prerequisites: Azure credentials and an existing resource group.
terraform {
  required_providers {
    azurerm = { source = "hashicorp/azurerm", version = "~> 4.0" }
  }
}

variable "name" { type = string }
variable "location" { type = string }
variable "resource_group" { type = string }
variable "db_name" { type = string }
variable "admin_user" { type = string }
variable "admin_password" {
  type      = string
  sensitive = true
}

provider "azurerm" { features {} }

resource "azurerm_postgresql_flexible_server" "tenant" {
  name                   = var.name
  resource_group_name    = var.resource_group
  location               = var.location
  version                = "17"
  administrator_login    = var.admin_user
  administrator_password = var.admin_password
  storage_mb             = 32768
  sku_name               = "B_Standard_B1ms"
  zone                   = "1"
}

resource "azurerm_postgresql_flexible_server_database" "tenant" {
  name      = var.db_name
  server_id = azurerm_postgresql_flexible_server.tenant.id
  charset   = "UTF8"
  collation = "en_US.utf8"
}

resource "azurerm_postgresql_flexible_server_firewall_rule" "clients" {
  name             = "allow-clients"
  server_id        = azurerm_postgresql_flexible_server.tenant.id
  start_ip_address = "0.0.0.0"
  end_ip_address   = "255.255.255.255"
}

output "host" { value = azurerm_postgresql_flexible_server.tenant.fqdn }
output "port" { value = 5432 }
output "username" { value = var.admin_user }
output "password" {
  value     = var.admin_password
  sensitive = true
}
