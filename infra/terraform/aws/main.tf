# Dedicated PostgreSQL server for one MyHRMSAdmin organisation (AWS RDS).
# Prerequisites: AWS credentials, a VPC with subnets and a security group.
terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
}

variable "name" { type = string }
variable "region" { type = string }
variable "db_name" { type = string }
variable "admin_user" { type = string }
variable "admin_password" {
  type      = string
  sensitive = true
}
variable "vpc_security_group_ids" { type = list(string) }
variable "subnet_ids" { type = list(string) }
variable "instance_class" {
  type    = string
  default = "db.t4g.micro"
}

provider "aws" { region = var.region }

resource "aws_db_subnet_group" "tenant" {
  name       = "${var.name}-subnets"
  subnet_ids = var.subnet_ids
}

resource "aws_db_instance" "tenant" {
  identifier             = var.name
  engine                 = "postgres"
  engine_version         = "17"
  instance_class         = var.instance_class
  allocated_storage      = 20
  storage_encrypted      = true
  db_name                = var.db_name
  username               = var.admin_user
  password               = var.admin_password
  db_subnet_group_name   = aws_db_subnet_group.tenant.name
  vpc_security_group_ids = var.vpc_security_group_ids
  skip_final_snapshot    = false
  deletion_protection    = true
}

output "host" { value = aws_db_instance.tenant.address }
output "port" { value = aws_db_instance.tenant.port }
output "username" { value = aws_db_instance.tenant.username }
output "password" {
  value     = var.admin_password
  sensitive = true
}
