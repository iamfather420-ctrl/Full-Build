FROM ghcr.io/cirruslabs/android-sdk@sha256:f9b3ea9ed2b5fc9522adae82c7b4622ab7aa54207ef532c8e615a347dca08f31

USER root
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl python3 unzip zip && rm -rf /var/lib/apt/lists/*

ARG GRADLE_VERSION=9.3.1
ARG GRADLE_SHA256=b266d5ff6b90eada6dc3b20cb090e3731302e553a27c5d3e4df1f0d76beaff06
RUN curl -fsSL "https://services.gradle.org/distributions/gradle-${GRADLE_VERSION}-bin.zip" -o /tmp/gradle.zip \
    && echo "${GRADLE_SHA256}  /tmp/gradle.zip" | sha256sum -c - \
    && unzip -q /tmp/gradle.zip -d /opt \
    && ln -s "/opt/gradle-${GRADLE_VERSION}/bin/gradle" /usr/local/bin/gradle \
    && rm /tmp/gradle.zip

ENV ANDROID_HOME=/opt/android-sdk-linux
ENV ANDROID_SDK_ROOT=/opt/android-sdk-linux
ENV PATH=/opt/android-sdk-linux/platform-tools:/opt/android-sdk-linux/build-tools/36.0.0:/opt/gradle-9.3.1/bin:${PATH}
ENV GRADLE_USER_HOME=/opt/solvex-gradle-cache
ENV HOME=/home/solvex-builder

RUN mkdir -p /opt/solvex-gradle-cache /opt/solvex-builder /opt/solvex-builder-src /workspace \
    && chown -R 65534:65534 /opt/solvex-gradle-cache /opt/solvex-builder /opt/solvex-builder-src /home

WORKDIR /opt/solvex-builder-src
COPY --chown=65534:65534 settings.gradle.kts gradle.properties index.html style.css app.js ./
COPY --chown=65534:65534 gradle ./gradle
COPY --chown=65534:65534 app ./app
COPY --chown=65534:65534 deploy/android-builder/entrypoint.py /opt/solvex-builder/entrypoint.py
COPY --chown=65534:65534 deploy/android-builder/recipe.json /opt/solvex-builder/recipe.json

USER 65534:65534
RUN gradle --no-daemon --stacktrace :app:assembleDebug :app:testDebugUnitTest \
    && rm -rf app/build

ENTRYPOINT ["python3", "/opt/solvex-builder/entrypoint.py"]
