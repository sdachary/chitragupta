# Static frontend export
FROM node:22-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --prefer-offline --no-audit
COPY . .
ARG NEXT_PUBLIC_APP_NAME=chitragupta
ARG NEXT_PUBLIC_CHITRAGUPTA_API_URL=https://chitragupta.vayalabs.in
ARG NEXT_PUBLIC_SUPABASE_URL=https://chitragupta.vayalabs.in
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ENV NEXT_PUBLIC_APP_NAME=$NEXT_PUBLIC_APP_NAME \
    NEXT_PUBLIC_CHITRAGUPTA_API_URL=$NEXT_PUBLIC_CHITRAGUPTA_API_URL \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY
RUN npx next build

# Native Go API + static file server
FROM golang:1.24-bookworm AS go
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -o /server .

FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /app
COPY --from=go /server /app/server
COPY --from=go /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=web /app/out /app/out
ENV PORT=8080 STATIC_DIR=/app/out
EXPOSE 8080
USER nonroot:nonroot
ENTRYPOINT ["/app/server"]
