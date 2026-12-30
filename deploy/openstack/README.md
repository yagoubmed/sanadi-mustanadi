# نشر SANADI على OpenStack (4 خوادم) — التخطيط الفعلي المنشور

## الخوادم والأدوار

| الخادم | الدور | IP عام | IP خاص | ما يعمل عليه فعلياً |
|---|---|---|---|---|
| `sanadi-front` | Public / Bastion + Reverse Proxy | `200.234.116.103` | `10.0.0.10` | Nginx (على المضيف، `/etc/nginx/sites-available/sanadi`) — لا حاويات Docker |
| `sanadi-app` | Private | — | `10.1.0.10` | `sanadi-api` (:4000)، `sanadi-web` (:3000)، `sanadi-worker`، `migrate` (لمرة واحدة) عبر `/opt/sanadi/app/docker-compose.yml` |
| `sanadi-data` | Private | — | `10.2.0.10` | `sanadi-postgres` (pgvector، بياناته `/data/postgresql/pgdata`) + `sanadi-redis` (بكلمة مرور) عبر `/opt/sanadi/data/docker-compose.yml` |
| `sanadi-storage` | Private | — | `10.3.0.10` | `sanadi-minio` (SILO، بياناته `/data/minio`) عبر `/opt/sanadi/minio/docker-compose.yml` |

> يوجد Router يربط الشبكات الأربع، وSecurity Groups مضبوطة. الوصول إلى الخوادم الخاصة يتم عبر SSH من `sanadi-front` باستخدام Agent Forwarding (`ssh -A`) من جهاز يملك المفتاح.

## مسار الطلبات

```
المتصفح ──HTTP 80──> sanadi-front (Nginx)
                        ├─ /          → 10.1.0.10:3000  (sanadi-web)
                        ├─ /api/*     → 10.1.0.10:4000  (sanadi-api)
                        ├─ /sanadi/*  → 10.3.0.10:9000  (MinIO، مع الحفاظ على Host)
                        └─ /storage/* → 10.3.0.10:9000/ (MinIO)

sanadi-app ──> 10.2.0.10:5432 (Postgres) / 6379 (Redis) / 10.3.0.10:9000 (MinIO)
```

`S3_PUBLIC_ENDPOINT="http://200.234.116.103"` مع bucket باسم `sanadi` ⇒ روابط التحميل الموقّعة تخرج بصيغة `http://200.234.116.103/sanadi/<key>?...` ويمرّرها Nginx إلى MinIO مع `proxy_set_header Host $http_host` حتى ينجح التحقق من التوقيع.

## ملفات المستودع المطابقة للمنشور

```
deploy/openstack/
  nginx.conf                     # نسخة /etc/nginx/sites-available/sanadi على sanadi-front
  docker-compose.app.yml         # نسخة /opt/sanadi/app/docker-compose.yml
  docker-compose.data.yml        # نسخة /opt/sanadi/data/docker-compose.yml
  docker-compose.storage.yml     # نسخة /opt/sanadi/minio/docker-compose.yml
  .env.app.example               # مفاتيح .env على sanadi-app (الأسرار مستبدلة بعناصر نائبة)
  .env.data.example
  .env.storage.example
```

## الوصول عبر Bastion
```bash
# من جهازك إلىfront
ssh -i ~/.ssh/your-key.pem ubuntu@200.234.116.103

# من front إلى الخوادم الخاصة (مع تمرير وكيل SSH)
ssh -A -i ~/.ssh/your-key.pem ubuntu@200.234.116.103
ssh ubuntu@10.1.0.10   # sanadi-app
ssh ubuntu@10.2.0.10   # sanadi-data
ssh ubuntu@10.3.0.10   # sanadi-storage
```

## التحقق من الحالة (من sanadi-front)
```bash
curl -fsS http://200.234.116.103/api/health
curl -fsSI http://200.234.116.103/ar
curl -s -o /dev/null -D - -X OPTIONS http://200.234.116.103/api/auth/login \
  -H 'Origin: http://200.234.116.103' -H 'Access-Control-Request-Method: POST'

ssh ubuntu@10.1.0.10 'sudo docker ps'
ssh ubuntu@10.2.0.10 'sudo docker ps'
ssh ubuntu@10.3.0.10 'sudo docker ps'
```

نتيجة التحقق في 2026-12-30:
- `/api/health` → `200` مع `database/redis/storage: up`.
- CORS preflight → `204` مع `Access-Control-Allow-Origin: http://200.234.116.103`.
- تسجيل الدخول بـ admin، `/api/auth/me`، `/api/library/search`، `/api/admin/analytics` → تعمل (3 مستندات، 630 ترجمة معتمدة، 21 تنزيلاً).
- `/sanadi/` → `403` (MinIO reachable، رفض قائمة مجهولة = طبيعي).

## تحديث الخدمات لاحقاً
```bash
# sanadi-app (بعد تحديث الصور على Docker Hub)
ssh ubuntu@10.1.0.10 'cd /opt/sanadi/app && sudo docker compose pull && sudo docker compose up -d'

# sanadi-data / sanadi-storage عند الحاجة
ssh ubuntu@10.2.0.10 'cd /opt/sanadi/data && sudo docker compose up -d'
ssh ubuntu@10.3.0.10 'cd /opt/sanadi/minio && sudo docker compose up -d'

# sanadi-front (تعديل Nginx)
sudo nginx -t && sudo systemctl reload nginx
```

> **تنبيه:** `NEXT_PUBLIC_API_URL` تُخبز في صورة `web` وقت البناء. الصورة المنشورة حالياً مبنية بـ `/api` (نفس الأصل)؛ أي تغيير لاحق في عنوان الموقع أو انتقال إلى HTTPS يتطلب إعادة بناء صورة `web` بالقيمة الجديدة، وتحديث `WEB_ORIGIN/WEB_ORIGINS/S3_PUBLIC_ENDPOINT` على `sanadi-app`.

## أمان
- لا تعرض المنافذ `3000/4000/5432/6379/9000/9001` للإنترنت؛ كلها مرتبطة بعناوين IP خاصة.
- غيّر الأسرار الافتراضية وكلمة مرور/admin قبل الاستخدام العام.
- للانتقال إلى HTTPS: شهادة على `sanadi-front` + تحديث `WEB_ORIGIN/WEB_ORIGINS/S3_PUBLIC_ENDPOINT` وإعادة بناء `web`.
