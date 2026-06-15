# Single-stage Dockerfile for a no-build-step game: just static HTML + assets.
# nginx:alpine serves the whole game directory at port 3000.
# Final image ~20 MB.

FROM nginx:alpine

RUN { \
      echo 'server {'; \
      echo '  listen 3000;'; \
      echo '  server_name _;'; \
      echo '  root /usr/share/nginx/html;'; \
      echo '  index index.html;'; \
      echo '  include /etc/nginx/mime.types;'; \
      echo '  default_type application/octet-stream;'; \
      echo '  # HTML must always revalidate so the arcade HOME overlay + game updates land immediately'; \
      echo '  location = /index.html {'; \
      echo '    add_header Cache-Control "no-cache";'; \
      echo '  }'; \
      echo '}'; \
    } > /etc/nginx/conf.d/default.conf

# Copy everything in the game directory into nginx's web root.
# Anything in .dockerignore is excluded.
COPY . /usr/share/nginx/html

EXPOSE 3000
CMD ["nginx", "-g", "daemon off;"]
