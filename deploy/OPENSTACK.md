# نشر سندي مستندي على OpenStack (Infomaniak Public Cloud)

الرابط `https://api.pub2.infomaniak.cloud/horizon/project/networks/` هو **صفحة الشبكات في لوحة Horizon**، وليس مكاناً لرفع ملفات المشروع. النشر يتم بإنشاء خادم افتراضي (VM) في OpenStack وتشغيل Docker Compose عليه، ثم فتح الوصول عبر Floating IP + نطاقين بـ HTTPS.

## 1) تجهيز الشبكة والأمان في Horizon (من صفحة Networks الحالية)

1. **Networks → Create Network**: أنشئ شبكة خاصة (مثلاً `sanadi-net`) مع Subnet (مثلاً `10.0.10.0/24`)، وفعّل DHCP.
2. **Routers → Create Router**: اربط الشبكة الخاصة بالشبكة الخارجية (`External Network` في Infomaniak، غالباً `ext-net`) حتى يحصل الخادم على إنترنت (مطلوب لتحميل صور Docker وحزم npm وشهادات Caddy ومزوّدي الذكاء الاصطناعي).
3. **Compute → Instances → Launch Instance**:
   - **Image**: `Ubuntu 24.04 LTS` (أو Debian 12).
   - **Flavor**: لا يقل عن **4 vCPU / 8 GB RAM / 40 GB Disk** (العامل يحتوي LibreOffice + Chromium + OCR + poppler؛ 2 GB غير كافية).
   - **Network**: الشبكة الخاصة التي أنشأتها.
   - **Key Pair**: أنشئ/استورد مفتاح SSH واحتفظ بملف `.pem`.
   - **Security Group**: أنشئ مجموعة تسمح بالدخول `TCP 22` (SSH)، `TCP 80`، `TCP 443` فقط (و`ICMP` اختياري). لا تفتح 3000/4000/9000 للعامة؛ Caddy سينشر الموقع و`/api` وملفات S3 عبر 80/443.
4. **Compute → Floating IPs**: احجز Floating IP واربطه بالخادم (`Associate`). هذا هو عنوانك العام الثابت.
5. **DNS**: أضف سجلّي `A` عند مزوّد النطاق ليشيرا إلى الـ Floating IP:
   - `library.example.com` → الواجهة + `/api`
   - `files.example.com` → روابط التحميل الموقّعة (S3/SILO)

   نطاقان منفصلان مطلوبان لأن توقيع SILO يفحص اسم المضيف (Host) في روابط التنزيل.

## 2) تثبيت Docker على الخادم

```bash
ssh -i sanadi-key.pem ubuntu@<FLOATING_IP>

sudo apt update && sudo apt install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker $USER
newgrp docker
```

## 3) (موصى به) تخزين دائم منفصل عبر Cinder Volume

بيانات PostgreSQL وRedis وSILO تُحفظ في Docker volumes على قرص الخادم. لفصلها عن قرص النظام:

1. من Horizon: **Volumes → Create Volume** بالحجم المناسب (مثلاً 100 GB)، ثم **Attach** إلى الخادم.
2. على الخادم (القرص المرفق غالباً `/dev/vdb`):

```bash
sudo mkfs.ext4 /dev/vdb
sudo mkdir -p /opt/sanadi-data
sudo mount /dev/vdb /opt/sanadi-data
echo '/dev/vdb /opt/sanadi-data ext4 defaults,nofail 0 2' | sudo tee -a /etc/fstab
sudo mkdir -p /opt/sanadi-data/docker
echo '{"data-root":"/opt/sanadi-data/docker"}' | sudo tee /etc/docker/daemon.json
sudo systemctl restart docker
```

## 4) جلب المشروع وضبط `.env`

```bash
cd /opt
sudo mkdir -p sanadi && sudo chown $USER:$USER sanadi
cd sanadi
git clone https://github.com/yagoubmed/sanadi-mustanadi.git .
cp .env.example .env
nano .env
```

القيم الإلزامية للإنتاج في `.env` (لا ترفع هذا الملف إلى GitHub، وهو مستثنى أصلاً في `.gitignore`):

```dotenv
NODE_ENV=production
JWT_SECRET=<openssl rand -hex 32>
S3_SECRET_KEY=<openssl rand -hex 32>
S3_ACCESS_KEY=sanadi
S3_BUCKET=sanadi

WEB_ORIGIN=https://library.example.com
WEB_ORIGINS=https://library.example.com
NEXT_PUBLIC_API_URL=https://library.example.com/api

# مفاتيح مزوّدي الذكاء الاصطناعي الحقيقية (لا تُرسل للمتصفح)
AI_PROVIDER=gemini
GEMINI_API_KEY=...
# إعدادات SMTP للاستعادة وخدمات البريد
SMTP_HOST=...
```

ولّد الأسرار بالأمر: `openssl rand -hex 32`.

> **مهم للأمان:** ملف `.env` المحلي الحالي يحتوي على مفاتيح حقيقية (SMTP وAI). أنشئ مفاتيح **جديدة** للإنتاج ولا تعِد استخدام المفاتيح القديمة، وغيّر كلمة مرور حساب التجربة `admin@sanadi.local / Admin12345!` فور أول دخول (أو احذف تشغيل `seed` من خدمة `migrate` في الإنتاج).

## 5) التشغيل مع HTTPS (Caddy)

الملفات `docker-compose.tls.yml` + `deploy/Caddyfile` جاهزة في المشروع وتُنشئ شهادات Let's Encrypt تلقائياً:

```bash
SANADI_DOMAIN=library.example.com \
SANADI_S3_DOMAIN=files.example.com \
SANADI_EMAIL=admin@example.com \
docker compose -f docker-compose.full.yml -f docker-compose.tls.yml up -d --build
```

تأكد أولاً أن سجلّي DNS يشيران إلى الـ Floating IP وأن المنفذين 80 و443 مفتوحان في Security Group، وإلا سيفشل إصدار شهادة Caddy.

## 6) التحقق

```bash
docker compose -f docker-compose.full.yml -f docker-compose.tls.yml ps
curl -fsS https://library.example.com/api/health
curl -I https://files.example.com/
```

افتح `https://library.example.com/ar`. يجب أن يعمل تسجيل الدخول، قراءة PDF بـ«ملء الشاشة»، وروابط تحميل PDF/Word من نطاق `files.example.com`.

## 7) التحديث والنسخ الاحتياطي

```bash
# تحديث الكود وإعادة بناء الخدمات المتغيرة فقط
git pull origin main
SANADI_DOMAIN=library.example.com SANADI_S3_DOMAIN=files.example.com SANADI_EMAIL=admin@example.com \
docker compose -f docker-compose.full.yml -f docker-compose.tls.yml up -d --build

# نسخة احتياطية لمرة واحدة من ملفات SILO
docker compose -f docker-compose.full.yml exec worker node scripts/backup-s3.mjs

# أو نسخ تلقائي يومي
docker compose -f docker-compose.full.yml --profile backup up -d
```

## ملاحظات Infomaniak الخاصة

- إذا كان مشروعك يستخدم **Infomaniak Object Storage (S3)** بدل SILO المحلي، يمكنك الاستغناء عن خدمة `minio` بضبط `S3_ENDPOINT` و`S3_PUBLIC_ENDPOINT` على نقطة S3 من Infomaniak مع الاحتفاظ بنفس `S3_ACCESS_KEY`/`S3_SECRET_KEY`؛ حينها لا تحتاج نطاق `files.*` منفصلاً إذا كان الوصول العام متاحاً عبر S3، لكن يبقى `api` مسؤولاً عن توقيع الروابط.
- لا تستخدم `docker compose down -v` على الخادم؛ سيحذف قواعد البيانات والملفات المرفوعة.
