FROM composer:2 AS vendor
WORKDIR /app
COPY composer.json composer.lock ./
RUN composer install --no-dev --no-interaction --prefer-dist --optimize-autoloader

FROM php:8.3-apache
RUN apt-get update \
    && apt-get install -y --no-install-recommends libcurl4-openssl-dev libzip-dev \
    && docker-php-ext-install curl pdo_mysql zip \
    && rm -rf /var/lib/apt/lists/* \
    && a2enmod rewrite headers
COPY --from=vendor /app/vendor /var/www/html/vendor
COPY . /var/www/html
# PHP stores sponsor logos and slide images here. Git does not keep the empty folders, so create them.
RUN mkdir -p /var/www/html/public/uploads/sponsors /var/www/html/public/uploads/presentation \
    && chown -R www-data:www-data /var/www/html/public/uploads
COPY apache.conf /etc/apache2/sites-available/000-default.conf
COPY php.ini /usr/local/etc/php/conf.d/matchpoint.ini
