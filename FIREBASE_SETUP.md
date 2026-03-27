# Thiết lập Firebase

Để lưu trữ dự án trên Firebase, làm theo các bước sau:

## 1. Tạo dự án Firebase

1. Vào [Firebase Console](https://console.firebase.google.com/)
2. Tạo dự án mới hoặc chọn dự án có sẵn
3. Bật **Authentication** → **Sign-in method**:
   - **Email/Password**: Bật
   - **Google**: Bật (chọn Provider, Email, Project support email)
4. Tạo ứng dụng Web: **Project settings** → **Your apps** → **Add app** (biểu tượng `</>`)

## 2. Cấu hình biến môi trường

1. Copy `.env.example` thành `.env`:
   ```bash
   cp .env.example .env
   ```

2. Điền thông tin từ Firebase Console vào `.env`:
   ```
   VITE_FIREBASE_API_KEY=your-api-key
   VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
   VITE_FIREBASE_PROJECT_ID=your-project-id
   VITE_FIREBASE_STORAGE_BUCKET=your-project.appspot.com
   VITE_FIREBASE_MESSAGING_SENDER_ID=your-sender-id
   VITE_FIREBASE_APP_ID=your-app-id
   ```

## 3. Firestore Security Rules

**Quan trọng:** Phải deploy rules, nếu không sẽ bị lỗi "Missing or insufficient permissions".

### Cách 1: Dùng Firebase CLI (khuyến nghị)

```bash
# Cài Firebase CLI nếu chưa có
npm i -g firebase-tools

# Đăng nhập và chọn project
firebase login
firebase use --add   # chọn project của bạn → đặt alias "default"

# Deploy rules
yarn firebase:deploy-rules
# hoặc: firebase deploy --only firestore:rules
```

### Cách 2: Copy thủ công trong Console

1. Mở [Firebase Console](https://console.firebase.google.com/) → chọn project
2. **Firestore Database** → tab **Rules** → **Edit rules**
3. Copy toàn bộ nội dung file `firestore.rules` (bao gồm `rules_version` và `match`) → **Publish**

### Đang gặp lỗi "Missing or insufficient permissions"?

1. **Kiểm tra đã deploy rules chưa** – Rules mặc định của Firebase chặn mọi request.
2. **Đã đăng nhập chưa** – Rules yêu cầu `request.auth != null`. Hãy đăng nhập trước khi tạo/load project.
3. **Kiểm tra rules trong Console** – Vào Firestore → Rules, xem rules hiện tại có giống `firestore.rules` không.

## 4. Chạy ứng dụng

```bash
yarn dev
```

- **Có cấu hình Firebase**: Dữ liệu lưu trên Firebase, đồng bộ giữa các thiết bị (cùng trình duyệt đã đăng nhập).
- **Không cấu hình Firebase**: Dữ liệu lưu trên `localStorage` như trước.

## Migration từ localStorage

Lần đầu chạy khi đã cấu hình Firebase, dữ liệu từ `localStorage` sẽ được tự động đồng bộ lên Firebase.
