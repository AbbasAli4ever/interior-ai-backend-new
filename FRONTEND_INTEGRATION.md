# Frontend Integration Guide — Interior AI Backend
> React Native Expo Mobile App

**Base URL:** `http://<your-server-ip>:3001`
**Swagger Docs:** `http://localhost:3001/api/docs`

---

## Table of Contents

1. [Setup & Configuration](#1-setup--configuration)
2. [Authentication Flow](#2-authentication-flow)
3. [Token Management](#3-token-management)
4. [Profile Management](#4-profile-management)
5. [S3 Image Uploads](#5-s3-image-uploads)
6. [API Reference](#6-api-reference)
   - [Auth Endpoints](#61-auth-endpoints)
   - [Design Endpoints](#62-design-endpoints)
   - [Design History](#63-design-history)
   - [Favourites](#64-favourites)
   - [Flux Image Generation](#65-flux-image-generation)
   - [OpenAI Image Generation](#66-openai-image-generation)
7. [Credit & Subscription System](#7-credit--subscription-system)
8. [Complete Flow Example](#8-complete-flow-example)
9. [Error Handling](#9-error-handling)
10. [Data Models](#10-data-models)

---

## 1. Setup & Configuration

### Install dependencies

```bash
npx expo install expo-image-picker expo-secure-store expo-file-system
npm install axios
```

### API client setup

```ts
// lib/api.ts
import axios from 'axios';
import * as SecureStore from 'expo-secure-store';

const BASE_URL = 'http://<your-server-ip>:3001'; // use your machine's LAN IP for device testing

export const api = axios.create({
  baseURL: BASE_URL,
});

// Attach access token to every request
api.interceptors.request.use(async (config) => {
  const token = await SecureStore.getItemAsync('access_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Auto-refresh on 401
api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    if (error.response?.status === 401 && !original._retry) {
      original._retry = true;
      const refreshed = await refreshTokens();
      if (refreshed) {
        original.headers.Authorization = `Bearer ${refreshed}`;
        return api(original);
      }
    }
    return Promise.reject(error);
  },
);
```

> **Local IP tip:** On macOS run `ifconfig | grep "inet "` to find your LAN IP (e.g. `192.168.1.5`). Use that instead of `localhost` when testing on a physical device.

---

## 2. Authentication Flow

### 2.1 Email / Password Sign Up

```ts
// POST /auth/signup
const signup = async (name: string, email: string, password: string) => {
  const { data } = await api.post('/auth/signup', { name, email, password });
  // data: { access_token: string, refresh_token: string }
  await SecureStore.setItemAsync('access_token', data.access_token);
  await SecureStore.setItemAsync('refresh_token', data.refresh_token);
  return data;
};
```

**Request body:**
```json
{
  "name": "Alice",
  "email": "alice@example.com",
  "password": "Secret123"
}
```

| Field | Type | Rules |
|-------|------|-------|
| `name` | string | required, min 3 chars |
| `email` | string | required, valid email |
| `password` | string | required, min 8 chars, must include uppercase, lowercase, and digit |

**Response (201):**
```json
{
  "access_token": "eyJhbGci...",
  "refresh_token": "eyJhbGci..."
}
```

**Error:** `400 Bad Request` — `"Email already exists"`

---

### 2.2 Email / Password Sign In

```ts
// POST /auth/signin
const signin = async (email: string, password: string) => {
  const { data } = await api.post('/auth/signin', { email, password });
  await SecureStore.setItemAsync('access_token', data.access_token);
  await SecureStore.setItemAsync('refresh_token', data.refresh_token);
  return data;
};
```

**Response (200):**
```json
{
  "access_token": "eyJhbGci...",
  "refresh_token": "eyJhbGci..."
}
```

**Error:** `403 Forbidden` — `"Credentials Invalid"`

---

### 2.3 Get Current User (`/auth/me`)

Call this after login to load the user's full profile into your app state.

```ts
// GET /auth/me  (requires Authorization: Bearer <access_token>)
const getMe = async () => {
  const { data } = await api.get('/auth/me');
  return data;
};
```

**Response (200):**
```json
{
  "name": "Alice",
  "email": "alice@example.com",
  "createdAt": "2026-03-17T12:34:56.789Z",
  "freeTrialsLeft": 3,
  "subscribed": false,
  "profilePicture": "interior-app/uuid.jpg",
  "profilePicturePublicUrl": "https://bucket.s3.region.amazonaws.com/interior-app/uuid.jpg"
}
```

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | Display name |
| `email` | string | Email address |
| `createdAt` | string | ISO date of account creation |
| `freeTrialsLeft` | number | Remaining free AI generation credits |
| `subscribed` | boolean | Whether user has an active subscription |
| `profilePicture` | string \| null | Internal S3 key — do not use directly for display |
| `profilePicturePublicUrl` | string \| null | Presigned S3 URL ready for `<Image>` — may be `null` if no picture set |

**Error:** `401 Unauthorized` — missing or expired access token.

> **Tip:** Call this on app launch after restoring tokens from `SecureStore` to verify the session is still valid.

```ts
const restoreSession = async () => {
  try {
    const user = await getMe();
    setUser(user);
  } catch {
    setUser(null); // redirect to login
  }
};
```

---

### 2.4 Google Sign In / Sign Up

The backend uses **Google ID token verification**. Obtain a Google `idToken` on the frontend and POST it to the backend — it will verify the token, then create a new account or link to an existing one automatically.

#### Setup — Google Cloud Console

1. Create **OAuth 2.0 Client IDs** for each platform (iOS, Android, Web) in Google Cloud Console.
2. Copy the **Web Client ID** — this is what the backend uses for token verification.
3. Set `GOOGLE_CLIENT_ID` in the server `.env` to the Web Client ID. Supports multiple comma-separated IDs: `GOOGLE_CLIENT_ID=web_client_id,ios_client_id`

---

#### Option A: `@react-native-google-signin/google-signin` (recommended for native builds)

```bash
npm install @react-native-google-signin/google-signin
```

Configure once on app start (e.g. `App.tsx`):

```ts
import { GoogleSignin } from '@react-native-google-signin/google-signin';

GoogleSignin.configure({
  webClientId: 'YOUR_WEB_CLIENT_ID.apps.googleusercontent.com', // must match GOOGLE_CLIENT_ID on server
  iosClientId: 'YOUR_IOS_CLIENT_ID.apps.googleusercontent.com', // iOS only
  offlineAccess: false,
});
```

Sign in and send `idToken` to backend:

```ts
import { GoogleSignin, statusCodes } from '@react-native-google-signin/google-signin';
import * as SecureStore from 'expo-secure-store';
import { api } from '../lib/api';

export const signInWithGoogle = async () => {
  try {
    await GoogleSignin.hasPlayServices();
    const userInfo = await GoogleSignin.signIn();
    const idToken = userInfo.data?.idToken;
    if (!idToken) throw new Error('No idToken returned from Google');

    const { data } = await api.post('/auth/oauth/google', { idToken });
    await SecureStore.setItemAsync('access_token', data.access_token);
    await SecureStore.setItemAsync('refresh_token', data.refresh_token);
    return data;
  } catch (error: any) {
    if (error.code === statusCodes.SIGN_IN_CANCELLED) throw new Error('Sign in cancelled');
    if (error.code === statusCodes.IN_PROGRESS) throw new Error('Sign in already in progress');
    if (error.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) throw new Error('Google Play Services not available');
    throw error;
  }
};
```

---

#### Option B: `expo-auth-session` (Expo Go / web compatible)

```ts
import * as Google from 'expo-auth-session/providers/google';
import * as WebBrowser from 'expo-web-browser';
import { useEffect } from 'react';
import * as SecureStore from 'expo-secure-store';
import { api } from '../lib/api';

WebBrowser.maybeCompleteAuthSession();

export function useGoogleAuth() {
  const [request, response, promptAsync] = Google.useAuthRequest({
    iosClientId: 'YOUR_IOS_CLIENT_ID.apps.googleusercontent.com',
    androidClientId: 'YOUR_ANDROID_CLIENT_ID.apps.googleusercontent.com',
    webClientId: 'YOUR_WEB_CLIENT_ID.apps.googleusercontent.com',
  });

  useEffect(() => {
    if (response?.type === 'success') {
      const idToken = response.authentication?.idToken;
      if (idToken) handleGoogleToken(idToken);
    }
  }, [response]);

  const handleGoogleToken = async (idToken: string) => {
    const { data } = await api.post('/auth/oauth/google', { idToken });
    await SecureStore.setItemAsync('access_token', data.access_token);
    await SecureStore.setItemAsync('refresh_token', data.refresh_token);
  };

  return { request, promptAsync };
}
```

**Endpoint:**
```
POST /auth/oauth/google
Content-Type: application/json
```

**Request body:**
```json
{ "idToken": "eyJhbGci..." }
```

**Response (200):**
```json
{ "access_token": "eyJhbGci...", "refresh_token": "eyJhbGci..." }
```

**Account behaviour:**
- No account → new account created using Google `name`, `email`, `sub`
- Account with same email → `googleId` linked to existing account
- Account with same `googleId` → existing account returned

**Errors:**
| Status | Message | Cause |
|--------|---------|-------|
| `403` | `"Invalid Google token"` | Token failed verification |
| `400` | `"idToken should not be empty"` | Missing field |

---

### 2.5 Apple Sign In

```ts
import * as AppleAuthentication from 'expo-apple-authentication';
import * as SecureStore from 'expo-secure-store';
import { api } from '../lib/api';

const appleLogin = async () => {
  const credential = await AppleAuthentication.signInAsync({
    requestedScopes: [
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ],
  });

  const fullName = credential.fullName
    ? `${credential.fullName.givenName ?? ''} ${credential.fullName.familyName ?? ''}`.trim()
    : undefined;

  const { data } = await api.post('/auth/oauth/apple', {
    identityToken: credential.identityToken,
    fullName, // optional — only available on first sign-in
  });

  await SecureStore.setItemAsync('access_token', data.access_token);
  await SecureStore.setItemAsync('refresh_token', data.refresh_token);
  return data;
};
```

> Set `APPLE_CLIENT_ID` in the server `.env` to your Apple Service ID.

---

### 2.6 Logout

```ts
// POST /auth/logout  (requires Authorization: Bearer <access_token>)
const logout = async () => {
  await api.post('/auth/logout');
  await SecureStore.deleteItemAsync('access_token');
  await SecureStore.deleteItemAsync('refresh_token');
};
```

---

## 3. Token Management

| Token | Expiry | Storage |
|-------|--------|---------|
| `access_token` | 15 minutes | `SecureStore` |
| `refresh_token` | 7 days | `SecureStore` |

The `access_token` is validated on every protected request. If it's expired **or** the user has logged out (no `refreshToken` in DB), the server returns `401`.

### Refresh tokens

```ts
// POST /auth/refresh  (requires Authorization: Bearer <refresh_token>)
const refreshTokens = async (): Promise<string | null> => {
  try {
    const refreshToken = await SecureStore.getItemAsync('refresh_token');
    if (!refreshToken) return null;

    const { data } = await axios.post(
      `${BASE_URL}/auth/refresh`,
      {},
      { headers: { Authorization: `Bearer ${refreshToken}` } },
    );

    await SecureStore.setItemAsync('access_token', data.access_token);
    await SecureStore.setItemAsync('refresh_token', data.refresh_token);
    return data.access_token;
  } catch {
    // Refresh failed — force re-login
    await SecureStore.deleteItemAsync('access_token');
    await SecureStore.deleteItemAsync('refresh_token');
    return null;
  }
};
```

> Both tokens are rotated on every refresh — always save both new values.

---

## 4. Profile Management

### 4.1 Update Name

```ts
// PATCH /auth/profile/name
const updateName = async (name: string) => {
  const { data } = await api.patch('/auth/profile/name', { name });
  return data; // { name: string }
};
```

**Rules:** min 3 characters

---

### 4.2 Update Email

```ts
// PATCH /auth/profile/email
const updateEmail = async (email: string) => {
  const { data } = await api.patch('/auth/profile/email', { email });
  return data; // { email: string }
};
```

---

### 4.3 Change Password

```ts
// PATCH /auth/profile/password
const changePassword = async (previousPassword: string, newPassword: string) => {
  const { data } = await api.patch('/auth/profile/password', {
    previousPassword,
    newPassword,
  });
  return data; // { success: true }
};
```

**Rules:** `newPassword` — min 8 chars, must include uppercase, lowercase, and a digit.

**Error:** `403 Forbidden` — wrong `previousPassword`

---

### 4.4 Upload Profile Picture

Profile pictures use **presigned S3 upload** (2-step): request an upload URL → PUT the file directly to S3.

**Step 1 — Get presigned URL**

```ts
// PATCH /auth/profile/picture?fileType=image/jpeg
const getProfilePictureUploadUrl = async (fileType = 'image/jpeg') => {
  const { data } = await api.patch('/auth/profile/picture', null, {
    params: { fileType },
  });
  return data;
  // { s3Key: string, uploadUrl: string, publicUrl: string }
};
```

**Step 2 — PUT file directly to S3**

```ts
import * as FileSystem from 'expo-file-system';

const uploadProfilePicture = async (imageUri: string) => {
  const { uploadUrl, s3Key, publicUrl } = await getProfilePictureUploadUrl('image/jpeg');

  // Upload directly to S3
  await FileSystem.uploadAsync(uploadUrl, imageUri, {
    httpMethod: 'PUT',
    headers: { 'Content-Type': 'image/jpeg' },
  });

  // publicUrl is now accessible — refresh /auth/me to get updated profilePicturePublicUrl
  return { s3Key, publicUrl };
};
```

---

## 5. S3 Image Uploads

For uploading room images before creating a design, use the presigned URL endpoint.

### 5.1 Get Upload URL

```ts
// GET /s3/presigned-url?fileType=image/jpeg
const getUploadUrl = async (fileType = 'image/jpeg') => {
  const { data } = await api.get('/s3/presigned-url', {
    params: { fileType },
  });
  return data;
  // { uploadUrl: string, publicUrl: string, s3Key: string }
};
```

### 5.2 Upload File to S3

```ts
import * as FileSystem from 'expo-file-system';

const uploadImageToS3 = async (imageUri: string): Promise<{ s3Key: string; publicUrl: string }> => {
  const { uploadUrl, publicUrl, s3Key } = await getUploadUrl('image/jpeg');

  await FileSystem.uploadAsync(uploadUrl, imageUri, {
    httpMethod: 'PUT',
    headers: { 'Content-Type': 'image/jpeg' },
  });

  return { s3Key, publicUrl };
};
```

**Response from `/s3/presigned-url`:**
```json
{
  "uploadUrl": "https://bucket.s3.region.amazonaws.com/interior-app/uuid.jpg?X-Amz-Algorithm=...",
  "publicUrl": "https://bucket.s3.region.amazonaws.com/interior-app/uuid.jpg",
  "s3Key": "interior-app/uuid.jpg"
}
```

> Use `publicUrl` as `originalImageUrl` when creating a design. `s3Key` is needed for Flux generation.

---

## 6. API Reference

### 6.1 Auth Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/auth/health` | None | Health check |
| `POST` | `/auth/signup` | None | Register with email/password |
| `POST` | `/auth/signin` | None | Login with email/password |
| `GET` | `/auth/me` | `access_token` | Get current user profile |
| `POST` | `/auth/refresh` | `refresh_token` | Rotate both tokens |
| `POST` | `/auth/logout` | `access_token` | Invalidate session |
| `POST` | `/auth/oauth/google` | None | Google sign in / sign up |
| `POST` | `/auth/oauth/apple` | None | Apple sign in / sign up |
| `PATCH` | `/auth/profile/name` | `access_token` | Update display name |
| `PATCH` | `/auth/profile/email` | `access_token` | Update email address |
| `PATCH` | `/auth/profile/password` | `access_token` | Change password |
| `PATCH` | `/auth/profile/picture` | `access_token` | Get presigned URL to upload profile picture |

---

### 6.2 Design Endpoints

#### Create Design

```
POST /designs
Authorization: Bearer <access_token>
Content-Type: application/json
```

```ts
const createDesign = async (design: CreateDesignPayload) => {
  const { data } = await api.post('/designs', design);
  return data; // Design object
};
```

**Request body:**
```json
{
  "category": "INTERIOR",
  "originalImageUrl": "https://bucket.s3.region.amazonaws.com/interior-app/uuid.jpg",
  "location": "Living Room",
  "style": "Modern",
  "colorPalette": "Warm Neutrals",
  "seedUsed": null
}
```

| Field | Type | Required | Values / Notes |
|-------|------|----------|----------------|
| `category` | string | ✅ | `INTERIOR`, `EXTERIOR`, `LANDSCAPE`, `NEW_FLOORING` |
| `originalImageUrl` | string | ✅ | Public S3 URL from upload step |
| `location` | string | ✅ | e.g. `"Living Room"`, `"Backyard"` |
| `style` | string | ✅ | e.g. `"Modern"`, `"Bohemian"` |
| `colorPalette` | string | ✅ | e.g. `"High-Contrast"`, `"Warm Neutrals"` |
| `seedUsed` | number \| null | ❌ | AI seed for reproducibility |

**Response (201):** Full `Design` object (see [Data Models](#10-data-models))

---

### 6.3 Design History

Retrieves all past AI-generated designs for the current user, with presigned image URLs ready for display.

```ts
// GET /design-history
const getDesignHistory = async () => {
  const { data } = await api.get('/design-history');
  return data; // { success: true, data: DesignHistoryItem[] }
};
```

**Response (200):**
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "userId": "uuid",
      "designId": "uuid",
      "createdAt": "2026-03-30T12:00:00.000Z",
      "originalImageKey": "interior-app/uuid.jpg",
      "originalImageUrl": "https://bucket.s3.region.amazonaws.com/...?X-Amz-...",
      "resultImageKey": "interior-app/result-uuid.jpg",
      "resultImageUrl": "https://bucket.s3.region.amazonaws.com/...?X-Amz-..."
    }
  ]
}
```

> `originalImageUrl` and `resultImageUrl` are presigned S3 URLs — pass them directly to `<Image source={{ uri: ... }} />`. They are time-limited, so do not cache them long-term.

---

### 6.4 Favourites

#### Get All Favourites

```ts
// GET /favourites
const getFavourites = async () => {
  const { data } = await api.get('/favourites');
  return data; // FavouriteItem[]
};
```

**Response (200):**
```json
[
  {
    "favouriteId": "uuid",
    "designId": "uuid",
    "createdAt": "2026-03-30T12:00:00.000Z",
    "original": {
      "s3Key": "interior-app/uuid.jpg",
      "publicUrl": "https://bucket.s3.region.amazonaws.com/interior-app/uuid.jpg",
      "presignedUrl": "https://bucket.s3.region.amazonaws.com/interior-app/uuid.jpg?X-Amz-..."
    },
    "result": {
      "s3Key": "interior-app/result-uuid.jpg",
      "publicUrl": "https://...",
      "presignedUrl": "https://...?X-Amz-..."
    }
  }
]
```

> Use `presignedUrl` for `<Image>` — it's time-limited but always valid at fetch time.

#### Add to Favourites

```ts
// POST /favourites
const addFavourite = async (designId: string) => {
  const { data } = await api.post('/favourites', { designId });
  return data; // { message: string, favouriteId: string }
};
```

**Response (201):**
```json
{
  "message": "Design added to favourites",
  "favouriteId": "uuid"
}
```

#### Remove from Favourites

```ts
// DELETE /favourites
const removeFavourite = async (designId: string) => {
  const { data } = await api.delete('/favourites', { data: { designId } });
  return data; // { message: string }
};
```

**Response (200):**
```json
{
  "message": "Design removed from favourites"
}
```

---

### 6.5 Flux Image Generation

All Flux endpoints are **auth required** and consume 1 credit per call. See [Credit & Subscription System](#7-credit--subscription-system).

#### Generate from Design (`flux-image-generation`)

The primary generation endpoint. Pass a saved `designId` — the backend fetches the image from S3, runs Flux Pro, uploads the result to S3, updates the design record, and creates a history entry.

```ts
// POST /flux-image-generation/flux-image-generation
const generateFluxFromDesign = async (designId: string) => {
  const { data } = await api.post(
    '/flux-image-generation/flux-image-generation',
    { designId },
    { timeout: 90000 }, // up to 60s — show a loading indicator
  );
  return data;
};
```

**Request body:**
```json
{ "designId": "uuid" }
```

**Response (201):**
```json
{
  "success": true,
  "resultImageUrl": "https://bucket.s3.region.amazonaws.com/interior-app/result-uuid.jpg",
  "resultImageKey": "interior-app/result-uuid.jpg",
  "creditsUsed": 1,
  "creditsRemaining": 9
}
```

**Side effects:**
- Uploads AI result to S3
- Updates `Design.resultImageUrl`
- Creates a `DesignHistory` record

---

#### Apply Style (`apply-style`)

Takes style/colour from one image and applies it to another, keeping the target composition intact.

```ts
// POST /flux-image-generation/apply-style
const applyStyle = async (sourceKey: string, targetKey: string, location: string) => {
  const { data } = await api.post(
    '/flux-image-generation/apply-style',
    { sourceKey, targetKey, location },
    { timeout: 90000 },
  );
  return data;
};
```

**Request body:**
```json
{
  "sourceKey": "interior-app/style-source.jpg",
  "targetKey": "interior-app/target-room.jpg",
  "location": "Living Room"
}
```

**Response:**
```json
{
  "success": true,
  "resultImageUrl": "https://bucket.s3.region.amazonaws.com/interior-app/result-uuid.jpg",
  "resultImageKey": "interior-app/result-uuid.jpg",
  "creditsUsed": 1
}
```

---

#### Generate from S3 Key with Custom Prompt (`generate-from-s3`)

Runs Flux generation on an S3 image with a fully custom prompt.

```ts
// POST /flux-image-generation/generate-from-s3
const generateFromS3 = async (s3Key: string, prompt: string) => {
  const { data } = await api.post(
    '/flux-image-generation/generate-from-s3',
    { s3Key, prompt },
    { timeout: 90000 },
  );
  return data;
};
```

**Request body:**
```json
{
  "s3Key": "interior-app/uuid.jpg",
  "prompt": "Make this a modern living room with warm tones and minimalist furniture"
}
```

**Response:**
```json
{
  "success": true,
  "resultImageUrl": "https://bucket.s3.region.amazonaws.com/interior-app/result-uuid.jpg",
  "resultImageKey": "interior-app/result-uuid.jpg",
  "creditsUsed": 1
}
```

**Errors (all Flux endpoints):**
| Status | Message | Cause |
|--------|---------|-------|
| `403` | `"Insufficient credits"` | No free trials left and no active subscription |
| `404` | `"Design not found"` | `designId` doesn't exist or belongs to another user |
| `500` | Internal Server Error | Flux API / S3 failure |

---

### 6.6 OpenAI Image Generation

All OpenAI endpoints are **public (no auth required)** and do **not** consume credits.

#### POST `/openai-prompt-generation/public-generate-image-dto`
Upload room image + design params → returns DALL-E 3 generated image URL.

```ts
const generateOpenAIImage = async (
  imageUri: string,
  style: string,
  colorPalette: string,
  location: string,
  category: string,
) => {
  const formData = new FormData();
  formData.append('style', style);
  formData.append('colorPalette', colorPalette);
  formData.append('location', location);
  formData.append('category', category);
  formData.append('image', { uri: imageUri, type: 'image/jpeg', name: 'room.jpg' } as any);

  const { data } = await api.post(
    '/openai-prompt-generation/public-generate-image-dto',
    formData,
    { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60000 },
  );
  return data;
};
```

**Response:**
```json
{
  "success": true,
  "imageUrl": "https://oaidalleapi...dalle3_generated.png",
  "roomDescription": "A rectangular room with vaulted ceilings...",
  "designDirective": "Redesign this exact room in Modern style...",
  "fullPromptSentToDalle": "You are generating a photorealistic interior design render...",
  "tokens": { "input": 420, "output": 280, "total": 700 },
  "cost": { "roomDescription": 0.000231, "imageGeneration": 0.04, "total": 0.040231 }
}
```

---

#### POST `/openai-prompt-generation/public-generate-image`
Same as above but uses a saved `designId` instead of inline params.

```ts
const generateImageFromDesignId = async (designId: string, imageUri: string) => {
  const formData = new FormData();
  formData.append('designId', designId);
  formData.append('image', { uri: imageUri, type: 'image/jpeg', name: 'room.jpg' } as any);

  const { data } = await api.post(
    '/openai-prompt-generation/public-generate-image',
    formData,
    { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60000 },
  );
  return data;
};
```

---

#### GET `/openai-prompt-generation/get-picture-generation`
**Auth required.** Generates a text prompt from a saved design (no image upload needed).

```ts
const generatePrompt = async (designId: string) => {
  const { data } = await api.get('/openai-prompt-generation/get-picture-generation', {
    params: { designId },
  });
  return data; // { success: true, prompt: "A breathtaking modern living room..." }
};
```

---

#### POST `/openai-prompt-generation/public-advanced-edit`
Advanced pipeline with mocked CV (segmentation + depth map + floor detection) → OpenAI image edit.

```ts
const advancedEdit = async (designId: string, prompt: string, imageUri: string) => {
  const formData = new FormData();
  formData.append('designId', designId);
  formData.append('prompt', prompt);
  formData.append('image', { uri: imageUri, type: 'image/jpeg', name: 'room.jpg' } as any);

  const { data } = await api.post(
    '/openai-prompt-generation/public-advanced-edit',
    formData,
    { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 90000 },
  );
  return data;
};
```

> **Note:** The CV pipeline is currently mocked. Real implementation requires a Python microservice.

---

## 7. Credit & Subscription System

Every Flux image generation call consumes **1 credit**. Credits come from two sources:

| Source | How |
|--------|-----|
| Free trials | Each new account starts with **3 free trials** (`freeTrialsLeft`) |
| Subscription | Purchased via RevenueCat in-app purchase, adds a credit pool |

**Credit deduction order:**
1. If `freeTrialsLeft > 0` → decrement `freeTrialsLeft`
2. Else if active subscription with remaining credits → deduct from subscription
3. Else → `403 "Insufficient credits"`

**Check current credits:** call `/auth/me` and read `freeTrialsLeft` and `subscribed`.

### Available subscription plans (RevenueCat product IDs)

| Product ID | Credits |
|------------|---------|
| `plan_10_usd_10_uses` | 10 credits |
| `plan_50_usd_50_uses` | 50 credits |
| `plan_100_usd_100_uses` | 100 credits |

> In-app purchase and subscription management is handled client-side via the RevenueCat SDK. The backend auto-processes events via webhook.

---

## 8. Complete Flow Example

Recommended end-to-end flow for generating an AI redesign:

```
1. User picks room photo (ImagePicker)
          ↓
2. GET /s3/presigned-url  →  upload image directly to S3
          ↓
3. POST /designs  →  create design record with originalImageUrl (S3 public URL)
          ↓
4. POST /flux-image-generation/flux-image-generation  { designId }
   (auth required, costs 1 credit, ~10–60s)
          ↓
5. Receive resultImageUrl  →  display result
          ↓
6. GET /design-history  →  show in history tab
   POST /favourites     →  let user save to favourites
```

### Example screen

```tsx
import React, { useState } from 'react';
import { View, Image, Button, ActivityIndicator, Text } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import { api } from '../lib/api';

export default function DesignScreen() {
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ quality: 0.8 });
    if (!result.canceled) setImageUri(result.assets[0].uri);
  };

  const generate = async () => {
    if (!imageUri) return;
    setLoading(true);
    setError(null);

    try {
      // Step 1: upload to S3
      const { data: urlData } = await api.get('/s3/presigned-url', {
        params: { fileType: 'image/jpeg' },
      });
      await FileSystem.uploadAsync(urlData.uploadUrl, imageUri, {
        httpMethod: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
      });

      // Step 2: create design
      const { data: design } = await api.post('/designs', {
        category: 'INTERIOR',
        originalImageUrl: urlData.publicUrl,
        location: 'Living Room',
        style: 'Modern Minimalist',
        colorPalette: 'Warm earth tones',
      });

      // Step 3: generate
      const { data: result } = await api.post(
        '/flux-image-generation/flux-image-generation',
        { designId: design.id },
        { timeout: 90000 },
      );

      setResultUrl(result.resultImageUrl);
    } catch (e: any) {
      setError(e.response?.data?.message ?? 'Generation failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={{ flex: 1, padding: 16 }}>
      <Button title="Pick Room Photo" onPress={pick} />
      {imageUri && <Image source={{ uri: imageUri }} style={{ width: '100%', height: 200, marginTop: 12 }} />}
      <Button title="Generate AI Redesign" onPress={generate} disabled={!imageUri || loading} />
      {loading && <ActivityIndicator size="large" style={{ marginTop: 20 }} />}
      {error && <Text style={{ color: 'red', marginTop: 8 }}>{error}</Text>}
      {resultUrl && <Image source={{ uri: resultUrl }} style={{ width: '100%', height: 300, marginTop: 12 }} />}
    </View>
  );
}
```

---

## 9. Error Handling

All errors follow NestJS's default format:

```json
{
  "statusCode": 403,
  "message": "Credentials Invalid",
  "error": "Forbidden"
}
```

| Status | Meaning | Common causes |
|--------|---------|---------------|
| `400` | Bad Request | Missing/invalid fields, email already exists, validation failure |
| `401` | Unauthorized | Missing or expired `access_token` |
| `403` | Forbidden | Wrong password, invalid/expired refresh token, insufficient credits, logged out |
| `404` | Not Found | Design not found or belongs to another user |
| `500` | Internal Server Error | OpenAI / Flux / S3 API failure |

### Helper

```ts
export const getErrorMessage = (error: any): string => {
  const msg = error?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(', ');
  return msg ?? 'Something went wrong. Please try again.';
};
```

---

## 10. Data Models

### UserProfile (from `/auth/me`)

```ts
interface UserProfile {
  name: string;
  email: string;
  createdAt: string;                      // ISO date string
  freeTrialsLeft: number;                 // remaining free generations
  subscribed: boolean;                    // active subscription flag
  profilePicture: string | null;          // internal S3 key — do not use for display
  profilePicturePublicUrl: string | null; // presigned URL — use this in <Image>
}
```

### JWT Payload (decoded from tokens)

```ts
interface JwtPayload {
  sub: string;    // user UUID
  email: string;
  name: string;
  iat: number;
  exp: number;
}
```

### Design

```ts
interface Design {
  id: string;
  userId: string;
  category: 'INTERIOR' | 'EXTERIOR' | 'LANDSCAPE' | 'NEW_FLOORING';
  originalImageUrl: string;
  resultImageUrl: string | null;
  location: string;
  style: string;
  colorPalette: string;
  seedUsed: bigint | null;
  createdAt: string; // ISO date string
}
```

### DesignHistoryItem

```ts
interface DesignHistoryItem {
  id: string;
  userId: string;
  designId: string;
  createdAt: string;
  originalImageKey: string | null;
  originalImageUrl: string | null; // presigned URL — use directly in <Image>
  resultImageKey: string | null;
  resultImageUrl: string | null;   // presigned URL — use directly in <Image>
}
```

### FavouriteItem

```ts
interface ImageUrls {
  s3Key: string | null;
  publicUrl: string | null;
  presignedUrl: string | null; // use this in <Image>
}

interface FavouriteItem {
  favouriteId: string;
  designId: string;
  createdAt: string;
  original: ImageUrls;
  result: ImageUrls;
}
```

### Auth Tokens

```ts
interface AuthTokens {
  access_token: string;   // JWT, expires in 15 minutes
  refresh_token: string;  // JWT, expires in 7 days
}
```

### S3 Upload URLs

```ts
interface S3PresignedUpload {
  uploadUrl: string;  // PUT this URL with the file — short-lived
  publicUrl: string;  // permanent public URL — use as originalImageUrl
  s3Key: string;      // internal key — needed for Flux endpoints
}
```

---

## Quick Reference

```
BASE URL: http://<ip>:3001
Swagger:  http://localhost:3001/api/docs

── Auth ──────────────────────────────────────────────────
GET   /auth/health
POST  /auth/signup              { name, email, password }
POST  /auth/signin              { email, password }
GET   /auth/me                  Bearer: access_token
POST  /auth/refresh             Bearer: refresh_token
POST  /auth/logout              Bearer: access_token
POST  /auth/oauth/google        { idToken }
POST  /auth/oauth/apple         { identityToken, fullName? }
PATCH /auth/profile/name        Bearer + { name }
PATCH /auth/profile/email       Bearer + { email }
PATCH /auth/profile/password    Bearer + { previousPassword, newPassword }
PATCH /auth/profile/picture     Bearer + ?fileType=image/jpeg  → presigned upload URL

── S3 ────────────────────────────────────────────────────
GET   /s3/presigned-url         Bearer + ?fileType=image/jpeg  → upload URL + publicUrl + s3Key

── Designs ───────────────────────────────────────────────
POST  /designs                  Bearer + JSON body → Design

── Design History ────────────────────────────────────────
GET   /design-history           Bearer → { success, data: DesignHistoryItem[] }

── Favourites ────────────────────────────────────────────
GET   /favourites               Bearer → FavouriteItem[]
POST  /favourites               Bearer + { designId }
DELETE /favourites              Bearer + { designId }

── Flux (auth + credits required) ───────────────────────
POST  /flux-image-generation/flux-image-generation   { designId }           ~10–60s
POST  /flux-image-generation/apply-style             { sourceKey, targetKey, location }
POST  /flux-image-generation/generate-from-s3        { s3Key, prompt }

── OpenAI (no auth, no credits) ─────────────────────────
GET   /openai-prompt-generation/get-picture-generation?designId=<id>   Bearer
POST  /openai-prompt-generation/public-generate-prompt        multipart: designId + image
POST  /openai-prompt-generation/public-generate-image         multipart: designId + image
POST  /openai-prompt-generation/public-generate-image-dto     multipart: style + colorPalette + location + category + image
POST  /openai-prompt-generation/public-advanced-edit          multipart: designId + prompt + image
```
