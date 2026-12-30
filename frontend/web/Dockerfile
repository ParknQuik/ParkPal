# Multi-stage build for optimized production image

# Stage 1: Build the application
FROM node:20-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies (including dev dependencies needed for build)
RUN npm ci --ignore-scripts

# Copy source code
COPY . .

# Remove any cached Vite build artifacts
RUN rm -rf node_modules/.vite dist

# Build arguments for environment variables
ARG VITE_API_BASE_URL
ARG VITE_GOOGLE_MAPS_API_KEY
ARG VITE_GOOGLE_MAP_ID
ARG VITE_GOOGLE_CLIENT_ID
ARG VITE_APPLE_SERVICES_ID
ARG VITE_APPLE_REDIRECT_URI
ARG VITE_FACEBOOK_APP_ID
ARG VITE_APP_ENV=production
ARG CACHE_BUST

# Set environment variables for Vite to pick up during build
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ENV VITE_GOOGLE_MAPS_API_KEY=$VITE_GOOGLE_MAPS_API_KEY
ENV VITE_GOOGLE_MAP_ID=$VITE_GOOGLE_MAP_ID
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID
ENV VITE_APPLE_SERVICES_ID=$VITE_APPLE_SERVICES_ID
ENV VITE_APPLE_REDIRECT_URI=$VITE_APPLE_REDIRECT_URI
ENV VITE_FACEBOOK_APP_ID=$VITE_FACEBOOK_APP_ID
ENV VITE_APP_ENV=$VITE_APP_ENV

# Print non-sensitive build settings only. Browser keys can still be visible in
# the generated app bundle, so restrict them at their provider.
RUN echo "=== Build Environment Variables ===" && \
    echo "VITE_API_BASE_URL=$VITE_API_BASE_URL" && \
    echo "VITE_APP_ENV=$VITE_APP_ENV" && \
    echo "CACHE_BUST=$CACHE_BUST" && \
    echo "===================================="

# Build the application with env vars
RUN npm run build
RUN node scripts/render-security-headers.mjs "$VITE_API_BASE_URL" security-headers.conf security-headers.rendered.conf

# Stage 2: Serve with nginx
FROM nginx:alpine

# Copy custom nginx config
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/security-headers.rendered.conf /etc/nginx/security-headers.conf

# Copy built assets from builder stage
COPY --from=builder /app/dist /usr/share/nginx/html

# Add healthcheck
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://localhost:80/health || exit 1

# Expose port 80
EXPOSE 80

# Start nginx
CMD ["nginx", "-g", "daemon off;"]
