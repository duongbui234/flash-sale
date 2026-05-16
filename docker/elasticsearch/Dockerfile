FROM docker.elastic.co/elasticsearch/elasticsearch:8.19.15

# Cài plugin ICU để analyzer tiếng Việt (vi_analyzer) hoạt động đúng
RUN bin/elasticsearch-plugin install --batch analysis-icu

# KHÔNG overwrite elasticsearch.yml — giữ default của image (đặc biệt network.host).
# Các setting custom (xpack.security.enabled, discovery.type, ...) đã được set qua
# environment variables trong docker-compose.yml.
