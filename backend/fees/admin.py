from django.contrib import admin
from .models import FeeStructure, Challan, Payment

admin.site.register(FeeStructure)
admin.site.register(Challan)
admin.site.register(Payment)