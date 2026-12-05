package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

type fakeStore struct {
	added       []SensorReading
	latest      []SensorReading
	ranged      []SensorReading
	latestErr   error
	rangeErr    error
	pingErr     error
	addErr      error
	addBatchErr error
	latestCalls int
	rangeFrom   int64
	rangeTo     int64
	rangeDevice string
	rangePoints int
}

func (store *fakeStore) Add(_ context.Context, reading SensorReading) error {
	if store.addErr != nil {
		return store.addErr
	}
	store.added = append(store.added, reading)
	return nil
}

func (store *fakeStore) AddBatch(_ context.Context, readings []SensorReading) error {
	if store.addBatchErr != nil {
		return store.addBatchErr
	}
	store.added = append(store.added, readings...)
	return nil
}

func (store *fakeStore) Latest(_ context.Context, limit int) ([]SensorReading, error) {
	store.latestCalls++
	if store.latestErr != nil {
		return nil, store.latestErr
	}

	if limit <= 0 || limit > len(store.latest) {
		limit = len(store.latest)
	}
	start := len(store.latest) - limit
	output := make([]SensorReading, limit)
	copy(output, store.latest[start:])
	return output, nil
}

func (store *fakeStore) Range(
	_ context.Context,
	fromTimestamp int64,
	toTimestamp int64,
	deviceID string,
	maxPoints int,
) ([]SensorReading, error) {
	if store.rangeErr != nil {
		return nil, store.rangeErr
	}

	store.rangeFrom = fromTimestamp
	store.rangeTo = toTimestamp
	store.rangeDevice = deviceID
	store.rangePoints = maxPoints

	if len(store.ranged) == 0 {
		return []SensorReading{}, nil
	}

	output := make([]SensorReading, len(store.ranged))
	copy(output, store.ranged)
	if maxPoints > 0 && len(output) > maxPoints {
		output = output[:maxPoints]
	}
	return output, nil
}

func (store *fakeStore) Ping(_ context.Context) error {
	return store.pingErr
}

func (store *fakeStore) Close() {}

type fakeAlertAnalyzer struct {
	alerts       []Alert
	err          error
	source       string
	calls        int
	lastReadings []SensorReading
}

func (analyzer *fakeAlertAnalyzer) Analyze(_ context.Context, readings []SensorReading) ([]Alert, error) {
	analyzer.calls++
	analyzer.lastReadings = append([]SensorReading(nil), readings...)
	if analyzer.err != nil {
		return nil, analyzer.err
	}
	output := make([]Alert, len(analyzer.alerts))
	copy(output, analyzer.alerts)
	return output, nil
}

func (analyzer *fakeAlertAnalyzer) Source() string {
	if analyzer.source == "" {
		return "test"
	}
	return analyzer.source
}

type fakeInsightsEngine struct {
	snapshot     InsightsSnapshot
	ready        bool
	readingCalls int
	batchCalls   int
}

func (engine *fakeInsightsEngine) Snapshot(limit int) (InsightsSnapshot, bool) {
	if !engine.ready {
		return InsightsSnapshot{}, false
	}
	snapshot := engine.snapshot
	snapshot.Insights = cloneAlerts(snapshot.Insights)
	if limit > 0 && len(snapshot.Insights) > limit {
		snapshot.Insights = snapshot.Insights[:limit]
	}
	return snapshot, true
}

func (engine *fakeInsightsEngine) OnReading(_ SensorReading) {
	engine.readingCalls++
}

func (engine *fakeInsightsEngine) OnBatch(_ []SensorReading) {
	engine.batchCalls++
}

type fakeOpsStore struct {
	*fakeStore
	mu     sync.Mutex
	events []OpsEvent
}

func (store *fakeOpsStore) AddOpsEvent(_ context.Context, event OpsEvent) error {
	if event.Kind == "backend_restarted" {
		return nil
	}
	store.mu.Lock()
	defer store.mu.Unlock()

	event.ID = int64(len(store.events) + 1)
	store.events = append(store.events, event)
	return nil
}

func (store *fakeOpsStore) LatestOpsEvents(_ context.Context, limit int) ([]OpsEvent, error) {
	store.mu.Lock()
	defer store.mu.Unlock()

	if limit <= 0 || limit > len(store.events) {
		limit = len(store.events)
	}

	output := make([]OpsEvent, 0, limit)
	for index := len(store.events) - 1; index >= 0 && len(output) < limit; index-- {
		output = append(output, store.events[index])
	}

	return output, nil
}

func (store *fakeOpsStore) hasEventKind(kind string) bool {
	store.mu.Lock()
	defer store.mu.Unlock()

	for _, event := range store.events {
		if event.Kind == kind {
			return true
		}
	}
	return false
}

func TestHandleIngestRejectsUnauthorized(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodPost, "/api/ingest", bytes.NewBufferString(`{}`))
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusUnauthorized {
		t.Fatalf("expected status %d, got %d", http.StatusUnauthorized, response.Code)
	}
}

func TestDecodeReadingSetsDefaultDeviceID(t *testing.T) {
	reading, err := DecodeReading([]byte(`{
		"timestamp":"1738886400",
		"temperature":"22.4",
		"pressure":"101305",
		"humidity":"40.1",
		"oxidised":"1.2",
		"reduced":"1.1",
		"nh3":"0.7",
		"pm1":"2",
		"pm2":"3",
		"pm10":"4"
	}`))
	if err != nil {
		t.Fatalf("decode reading: %v", err)
	}
	if reading.DeviceID != defaultDeviceID {
		t.Fatalf("expected default device id %q, got %q", defaultDeviceID, reading.DeviceID)
	}
}

func TestDecodeReadingRejectsFractionalTimestamp(t *testing.T) {
	for _, timestamp := range []string{`"1738886400.5"`, `1738886400.5`} {
		payload := strings.Replace(validReadingPayload, `"1738886400"`, timestamp, 1)
		if _, err := DecodeReading([]byte(payload)); err == nil {
			t.Errorf("accepted fractional timestamp %s", timestamp)
		}
	}
}

func TestDecodeReadingAcceptsDeviceID(t *testing.T) {
	reading, err := DecodeReading([]byte(`{
		"device_id":"pi-abc",
		"timestamp":"1738886400",
		"temperature":"22.4",
		"pressure":"101305",
		"humidity":"40.1",
		"oxidised":"1.2",
		"reduced":"1.1",
		"nh3":"0.7",
		"pm1":"2",
		"pm2":"3",
		"pm10":"4"
	}`))
	if err != nil {
		t.Fatalf("decode reading: %v", err)
	}
	if reading.DeviceID != "pi-abc" {
		t.Fatalf("expected device id pi-abc, got %q", reading.DeviceID)
	}
}

func TestHandleIngestAcceptsStringAndNumberPayloads(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	payload := map[string]any{
		"timestamp":   "1738886400",
		"temperature": "22.4",
		"pressure":    101305.2,
		"humidity":    "40.1",
		"oxidised":    "1.2",
		"reduced":     "1.1",
		"nh3":         "0.7",
		"pm1":         "2",
		"pm2":         3,
		"pm10":        "4",
	}

	encoded, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}

	request := httptest.NewRequest(http.MethodPost, "/api/ingest", bytes.NewReader(encoded))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-API-Key", "secret")
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusAccepted {
		t.Fatalf("expected status %d, got %d", http.StatusAccepted, response.Code)
	}

	if len(store.added) != 1 {
		t.Fatalf("expected one stored reading, got %d", len(store.added))
	}
}

func TestHandleIngestBatchAcceptsMultipleReadings(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodPost, "/api/ingest/batch", bytes.NewBufferString(`[
		{"timestamp":"1738886400","temperature":"22.4","pressure":"101305","humidity":"40.1","oxidised":"1.2","reduced":"1.1","nh3":"0.7","pm1":"2","pm2":"3","pm10":"4"},
		{"timestamp":"1738886401","temperature":"22.5","pressure":"101300","humidity":"40.2","oxidised":"1.3","reduced":"1.0","nh3":"0.8","pm1":"3","pm2":"4","pm10":"5"}
	]`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-API-Key", "secret")
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusAccepted {
		t.Fatalf("expected status %d, got %d", http.StatusAccepted, response.Code)
	}

	if len(store.added) != 2 {
		t.Fatalf("expected two stored readings, got %d", len(store.added))
	}
	var acknowledgement struct {
		Persisted bool `json:"persisted"`
	}
	if err := json.NewDecoder(response.Body).Decode(&acknowledgement); err != nil || !acknowledgement.Persisted {
		t.Fatalf("expected explicit durable acknowledgement, got %+v (error %v)", acknowledgement, err)
	}
}

func TestHandleIngestBatchDedupesDeviceTimestamp(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodPost, "/api/ingest/batch", bytes.NewBufferString(`[
		{"device_id":"pi-1","timestamp":"1738886400","temperature":"22.4","pressure":"101305","humidity":"40.1","oxidised":"1.2","reduced":"1.1","nh3":"0.7","pm1":"2","pm2":"3","pm10":"4"},
		{"device_id":"pi-1","timestamp":"1738886400","temperature":"22.5","pressure":"101300","humidity":"40.2","oxidised":"1.3","reduced":"1.0","nh3":"0.8","pm1":"3","pm2":"4","pm10":"5"}
	]`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-API-Key", "secret")
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusAccepted {
		t.Fatalf("expected status %d, got %d", http.StatusAccepted, response.Code)
	}
	if len(store.added) != 1 {
		t.Fatalf("expected one stored reading after dedupe, got %d", len(store.added))
	}
	if store.added[0].PM2 != 4 {
		t.Fatalf("expected last duplicate to win with pm2=4, got %.1f", store.added[0].PM2)
	}
}

func TestHandleIngestBatchReturnsRetryableFailureWhenOnlyLiveDataIsAvailable(t *testing.T) {
	store := NewRuntimeStore(nil)
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodPost, "/api/ingest/batch", bytes.NewBufferString(`[
		{"timestamp":"1738886400","temperature":"22.4","pressure":"101305","humidity":"40.1","oxidised":"1.2","reduced":"1.1","nh3":"0.7","pm1":"2","pm2":"3","pm10":"4"},
		{"timestamp":"1738886401","temperature":"22.5","pressure":"101300","humidity":"40.2","oxidised":"1.3","reduced":"1.0","nh3":"0.8","pm1":"3","pm2":"4","pm10":"5"}
	]`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-API-Key", "secret")
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected status %d, got %d", http.StatusServiceUnavailable, response.Code)
	}

	readingsRequest := httptest.NewRequest(http.MethodGet, "/api/readings?source=live&limit=2", nil)
	readingsResponse := httptest.NewRecorder()

	handler.ServeHTTP(readingsResponse, readingsRequest)

	if readingsResponse.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, readingsResponse.Code)
	}

	var payload struct {
		Readings []SensorReading `json:"readings"`
	}
	if err := json.NewDecoder(readingsResponse.Body).Decode(&payload); err != nil {
		t.Fatalf("decode readings response: %v", err)
	}

	if len(payload.Readings) != 2 {
		t.Fatalf("expected 2 live readings, got %d", len(payload.Readings))
	}
}

func TestHandleLivePublishesWithoutPersisting(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodPost, "/api/live", bytes.NewBufferString(`{
		"timestamp":"1738886400",
		"temperature":"22.4",
		"pressure":"101305",
		"humidity":"40.1",
		"oxidised":"1.2",
		"reduced":"1.1",
		"nh3":"0.7",
		"pm1":"2",
		"pm2":"3",
		"pm10":"4"
	}`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-API-Key", "secret")
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusAccepted {
		t.Fatalf("expected status %d, got %d", http.StatusAccepted, response.Code)
	}
	if len(store.added) != 0 {
		t.Fatalf("expected no persisted readings, got %d", len(store.added))
	}
}

func TestHandleLiveUpdatesInsightsEngine(t *testing.T) {
	store := &fakeStore{}
	insights := &fakeInsightsEngine{}
	api := NewAPI(store, "secret")
	api.insightsEngine = insights
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodPost, "/api/live", bytes.NewBufferString(`{
		"timestamp":"1738886400",
		"temperature":"22.4",
		"pressure":"101305",
		"humidity":"40.1",
		"oxidised":"1.2",
		"reduced":"1.1",
		"nh3":"0.7",
		"pm1":"2",
		"pm2":"3",
		"pm10":"4"
	}`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-API-Key", "secret")
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusAccepted {
		t.Fatalf("expected status %d, got %d", http.StatusAccepted, response.Code)
	}
	if insights.readingCalls != 1 {
		t.Fatalf("expected live reading to update insights engine once, got %d", insights.readingCalls)
	}
}

func TestHandleLiveStatusReportsStreamSubscribers(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	_, unsubscribe := subscribeForTest(t, api.stream, "")
	defer unsubscribe()
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/live/status", nil)
	request.Header.Set("X-API-Key", "secret")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}

	var payload struct {
		SubscriberCount int `json:"subscriber_count"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	if payload.SubscriberCount != 1 {
		t.Fatalf("expected one subscriber, got %d", payload.SubscriberCount)
	}
}

func TestHandleStreamFlushesInitialComment(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	testServer := httptest.NewServer(api.Handler())
	defer testServer.Close()

	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()

	request, err := http.NewRequestWithContext(ctx, http.MethodGet, testServer.URL+"/api/stream", nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}

	response, err := testServer.Client().Do(request)
	if err != nil {
		t.Fatalf("stream request: %v", err)
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.StatusCode)
	}

	buffer := make([]byte, len(": connected\n\n"))
	if _, err := io.ReadFull(response.Body, buffer); err != nil {
		t.Fatalf("read initial stream comment: %v", err)
	}
	if string(buffer) != ": connected\n\n" {
		t.Fatalf("expected initial stream comment, got %q", string(buffer))
	}
}

func TestStreamLimitsPreserveIngestCapacity(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		store := &fakeStore{}
		api := NewAPI(store, "secret")
		api.stream = newStreamHub(2, 1)
		handler := api.Handler()

		openStream := func(remoteAddr string, wantStatus int) context.CancelFunc {
			t.Helper()
			ctx, cancel := context.WithCancel(t.Context())
			t.Cleanup(cancel)
			request := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/stream", nil)
			request.RemoteAddr = remoteAddr
			response := httptest.NewRecorder()
			go handler.ServeHTTP(response, request)
			synctest.Wait()
			if response.Code != wantStatus {
				t.Fatalf("stream from %s: got %d, want %d", remoteAddr, response.Code, wantStatus)
			}
			if wantStatus == http.StatusOK {
				if !response.Flushed {
					t.Fatal("accepted stream did not flush its initial response")
				}
			} else if response.Header().Get("Retry-After") == "" {
				t.Fatal("rejected stream did not specify Retry-After")
			}
			return cancel
		}

		disconnect := openStream("192.0.2.1:1000", http.StatusOK)
		openStream("192.0.2.1:1001", http.StatusTooManyRequests)
		openStream("192.0.2.2:1000", http.StatusOK)
		openStream("192.0.2.3:1000", http.StatusServiceUnavailable)

		request := httptest.NewRequest(http.MethodPost, "/api/ingest/batch", strings.NewReader("["+validReadingPayload+"]"))
		request.Header.Set("X-API-Key", "secret")
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusAccepted || len(store.added) != 1 {
			t.Fatalf("ingest at stream capacity: got HTTP %d and %d stored readings", response.Code, len(store.added))
		}

		disconnect()
		synctest.Wait()
		openStream("192.0.2.1:1002", http.StatusOK)
	})
}

func TestHandleIngestFallsBackToLiveOnlyWhenDurableStoreUnavailable(t *testing.T) {
	store := NewRuntimeStore(nil)
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodPost, "/api/ingest", bytes.NewBufferString(`{
		"timestamp":"1738886400",
		"temperature":"22.4",
		"pressure":"101305",
		"humidity":"40.1",
		"oxidised":"1.2",
		"reduced":"1.1",
		"nh3":"0.7",
		"pm1":"2",
		"pm2":"3",
		"pm10":"4"
	}`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-API-Key", "secret")
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusAccepted {
		t.Fatalf("expected status %d, got %d", http.StatusAccepted, response.Code)
	}

	readingsRequest := httptest.NewRequest(http.MethodGet, "/api/readings?source=live&limit=1", nil)
	readingsResponse := httptest.NewRecorder()
	handler.ServeHTTP(readingsResponse, readingsRequest)

	var payload struct {
		Readings []SensorReading `json:"readings"`
	}
	if err := json.NewDecoder(readingsResponse.Body).Decode(&payload); err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	if len(payload.Readings) != 1 {
		t.Fatalf("expected one live reading, got %d", len(payload.Readings))
	}
}

func TestHandleIngestBatchRejectsOversizedBatch(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	items := make([]string, 0, maxBatchSize+1)
	for i := 0; i <= maxBatchSize; i++ {
		items = append(items, `{"timestamp":"1738886400","temperature":"22.4","pressure":"101305","humidity":"40.1","oxidised":"1.2","reduced":"1.1","nh3":"0.7","pm1":"2","pm2":"3","pm10":"4"}`)
	}
	payload := "[" + strings.Join(items, ",") + "]"

	request := httptest.NewRequest(http.MethodPost, "/api/ingest/batch", bytes.NewBufferString(payload))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-API-Key", "secret")
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected status %d, got %d", http.StatusBadRequest, response.Code)
	}
}

func TestHandleIngestReturnsInternalErrorWhenStoreFails(t *testing.T) {
	store := &fakeStore{addErr: errors.New("write failed")}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodPost, "/api/ingest", bytes.NewBufferString(`{
		"timestamp":"1738886400",
		"temperature":"22.4",
		"pressure":"101305",
		"humidity":"40.1",
		"oxidised":"1.2",
		"reduced":"1.1",
		"nh3":"0.7",
		"pm1":"2",
		"pm2":"3",
		"pm10":"4"
	}`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-API-Key", "secret")
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusInternalServerError {
		t.Fatalf("expected status %d, got %d", http.StatusInternalServerError, response.Code)
	}
}

func TestHandleHealth(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/health", nil)
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}
}

func TestHandleReady(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/ready", nil)
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}
}

func TestHandleReadyReturnsServiceUnavailableWhenStoreUnreachable(t *testing.T) {
	store := &fakeStore{pingErr: errors.New("db down")}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/ready", nil)
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected status %d, got %d", http.StatusServiceUnavailable, response.Code)
	}
}

func TestRuntimeStoreConnectsLazily(t *testing.T) {
	runtimeStore := NewRuntimeStore(nil)
	connectCalls := 0
	durableStore := &fakeStore{}
	runtimeStore.SetConnector(func(_ context.Context) (Store, error) {
		connectCalls++
		return durableStore, nil
	})

	if runtimeStore.HasStore() {
		t.Fatalf("expected runtime store to start without durable store")
	}

	if err := runtimeStore.Add(context.Background(), SensorReading{Timestamp: 1738886400}); err != nil {
		t.Fatalf("add via lazy store: %v", err)
	}
	if connectCalls != 1 {
		t.Fatalf("expected one connect call, got %d", connectCalls)
	}
	if !runtimeStore.HasStore() {
		t.Fatalf("expected runtime store to keep connected store")
	}
	if len(durableStore.added) != 1 {
		t.Fatalf("expected one stored reading, got %d", len(durableStore.added))
	}
}

func TestNewAPIDoesNotConnectLazyStoreAtStartup(t *testing.T) {
	runtimeStore := NewRuntimeStore(nil)
	connectCalls := 0
	runtimeStore.SetConnector(func(_ context.Context) (Store, error) {
		connectCalls++
		return &fakeStore{}, nil
	})

	_ = NewAPI(runtimeStore, "secret")

	if connectCalls != 0 {
		t.Fatalf("expected no startup connect calls, got %d", connectCalls)
	}
}

func TestLiveTelemetryDoesNotConnectLazyStoreForOpsEvents(t *testing.T) {
	runtimeStore := NewRuntimeStore(nil)
	connectMu := sync.Mutex{}
	connectCalls := 0
	runtimeStore.SetConnector(func(_ context.Context) (Store, error) {
		connectMu.Lock()
		defer connectMu.Unlock()
		connectCalls++
		return &fakeOpsStore{fakeStore: &fakeStore{}}, nil
	})
	api := NewAPI(runtimeStore, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodPost, "/api/live", bytes.NewBufferString(`{
		"timestamp":"1738886400",
		"temperature":"22.4",
		"pressure":"101305",
		"humidity":"40.1",
		"oxidised":"1.2",
		"reduced":"1.1",
		"nh3":"0.7",
		"pm1":"2",
		"pm2":"3",
		"pm10":"4"
	}`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-API-Key", "secret")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusAccepted {
		t.Fatalf("expected status %d, got %d", http.StatusAccepted, response.Code)
	}

	time.Sleep(50 * time.Millisecond)
	connectMu.Lock()
	gotConnectCalls := connectCalls
	connectMu.Unlock()
	if gotConnectCalls != 0 {
		t.Fatalf("expected live telemetry not to connect lazy store, got %d calls", gotConnectCalls)
	}
}

func TestInsightsStartupDoesNotConnectLazyStore(t *testing.T) {
	runtimeStore := NewRuntimeStore(nil)
	connectMu := sync.Mutex{}
	connectCalls := 0
	runtimeStore.SetConnector(func(_ context.Context) (Store, error) {
		connectMu.Lock()
		defer connectMu.Unlock()
		connectCalls++
		return &fakeStore{}, nil
	})

	analyzer := &fakeAlertAnalyzer{}
	_ = NewAPI(runtimeStore, "secret", WithAlertAnalyzer(analyzer))

	time.Sleep(50 * time.Millisecond)
	connectMu.Lock()
	gotConnectCalls := connectCalls
	connectMu.Unlock()
	if gotConnectCalls != 0 {
		t.Fatalf("expected insights startup not to connect lazy store, got %d calls", gotConnectCalls)
	}
	if analyzer.calls != 0 {
		t.Fatalf("expected no analysis without live or durable readings, got %d calls", analyzer.calls)
	}
}

func TestHandleReadingsReturnsOKWithoutReadKey(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/readings?limit=1", nil)
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}
}

func TestHandleReadingsRequiresReadKeyWhenConfigured(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret", WithReadAPIKey("read-secret"))
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/readings?limit=1", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusUnauthorized {
		t.Fatalf("expected status %d, got %d", http.StatusUnauthorized, response.Code)
	}

	authorizedRequest := httptest.NewRequest(http.MethodGet, "/api/readings?limit=1", nil)
	authorizedRequest.Header.Set("X-Read-API-Key", "read-secret")
	authorizedResponse := httptest.NewRecorder()
	handler.ServeHTTP(authorizedResponse, authorizedRequest)

	if authorizedResponse.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, authorizedResponse.Code)
	}

	queryRequest := httptest.NewRequest(http.MethodGet, "/api/readings?limit=1&read_key=read-secret", nil)
	queryResponse := httptest.NewRecorder()
	handler.ServeHTTP(queryResponse, queryRequest)

	if queryResponse.Code != http.StatusOK {
		t.Fatalf("expected query auth status %d, got %d", http.StatusOK, queryResponse.Code)
	}
}

func TestHandleReadingsRateLimitsByClientIP(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(
		store,
		"secret",
		WithReadRateLimit(ReadRateLimitConfig{Requests: 2, Window: time.Minute}),
	)
	handler := api.Handler()

	for index := 0; index < 2; index++ {
		request := httptest.NewRequest(http.MethodGet, "/api/readings?limit=1", nil)
		request.RemoteAddr = "203.0.113.2:5050"
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusOK {
			t.Fatalf("expected status %d for request %d, got %d", http.StatusOK, index+1, response.Code)
		}
	}

	request := httptest.NewRequest(http.MethodGet, "/api/readings?limit=1", nil)
	request.RemoteAddr = "203.0.113.2:5050"
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusTooManyRequests {
		t.Fatalf("expected status %d, got %d", http.StatusTooManyRequests, response.Code)
	}
	if response.Header().Get("Retry-After") == "" {
		t.Fatalf("expected Retry-After header")
	}
}

func TestHandleReadingsRangeQuery(t *testing.T) {
	store := &fakeStore{
		ranged: []SensorReading{
			{Timestamp: 1738886400, PM2: 3.2, PM10: 6.4},
			{Timestamp: 1738888200, PM2: 4.1, PM10: 7.2},
		},
	}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(
		http.MethodGet,
		"/api/readings?from=1738886400000&to=1738889999000&max_points=2",
		nil,
	)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}
	if store.rangeFrom != 1738886400 {
		t.Fatalf("expected range from in seconds, got %d", store.rangeFrom)
	}
	if store.rangeTo != 1738889999 {
		t.Fatalf("expected range to in seconds, got %d", store.rangeTo)
	}
	if store.rangePoints != 2 {
		t.Fatalf("expected max_points=2, got %d", store.rangePoints)
	}
}

func TestHandleReadingsRangePassesDeviceID(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(
		http.MethodGet,
		"/api/readings?from=1738886400000&to=1738889999000&device_id=pi-1&max_points=2",
		nil,
	)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}
	if store.rangeDevice != "pi-1" {
		t.Fatalf("expected device_id pi-1, got %q", store.rangeDevice)
	}
}

func TestHandleReadingsRangeRequiresBothBounds(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/readings?from=1738886400", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected status %d, got %d", http.StatusBadRequest, response.Code)
	}
}

func TestHandleReadingsReturnsLiveBufferWithoutStoreQuery(t *testing.T) {
	store := &fakeStore{
		latestErr: errors.New("store should not be called"),
	}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	liveRequest := httptest.NewRequest(http.MethodPost, "/api/live", bytes.NewBufferString(`{
		"timestamp":"1738886400",
		"temperature":"22.4",
		"pressure":"101305",
		"humidity":"40.1",
		"oxidised":"1.2",
		"reduced":"1.1",
		"nh3":"0.7",
		"pm1":"2",
		"pm2":"3",
		"pm10":"4"
	}`))
	liveRequest.Header.Set("Content-Type", "application/json")
	liveRequest.Header.Set("X-API-Key", "secret")
	liveResponse := httptest.NewRecorder()
	handler.ServeHTTP(liveResponse, liveRequest)

	request := httptest.NewRequest(http.MethodGet, "/api/readings?source=live&limit=1", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}

	var payload struct {
		Readings []SensorReading `json:"readings"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	if len(payload.Readings) != 1 {
		t.Fatalf("expected one live reading, got %d", len(payload.Readings))
	}
	if payload.Readings[0].Timestamp != 1738886400 {
		t.Fatalf("expected timestamp 1738886400, got %d", payload.Readings[0].Timestamp)
	}
}

func TestHandleReadingsLiveBufferFiltersDeviceID(t *testing.T) {
	store := &fakeStore{
		latestErr: errors.New("store should not be called"),
	}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	for _, payload := range []string{
		`{"device_id":"pi-1","timestamp":"1738886400","temperature":"22.4","pressure":"101305","humidity":"40.1","oxidised":"1.2","reduced":"1.1","nh3":"0.7","pm1":"2","pm2":"3","pm10":"4"}`,
		`{"device_id":"pi-2","timestamp":"1738886401","temperature":"22.5","pressure":"101300","humidity":"40.2","oxidised":"1.3","reduced":"1.0","nh3":"0.8","pm1":"3","pm2":"4","pm10":"5"}`,
	} {
		liveRequest := httptest.NewRequest(http.MethodPost, "/api/live", bytes.NewBufferString(payload))
		liveRequest.Header.Set("Content-Type", "application/json")
		liveRequest.Header.Set("X-API-Key", "secret")
		liveResponse := httptest.NewRecorder()
		handler.ServeHTTP(liveResponse, liveRequest)
		if liveResponse.Code != http.StatusAccepted {
			t.Fatalf("expected live status %d, got %d", http.StatusAccepted, liveResponse.Code)
		}
	}

	request := httptest.NewRequest(http.MethodGet, "/api/readings?source=live&limit=10&device_id=pi-2", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}

	var payload struct {
		Readings []SensorReading `json:"readings"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	if len(payload.Readings) != 1 {
		t.Fatalf("expected one live reading, got %d", len(payload.Readings))
	}
	if payload.Readings[0].DeviceID != "pi-2" {
		t.Fatalf("expected pi-2 reading, got %q", payload.Readings[0].DeviceID)
	}
}

func TestHandleReadingsReturnsServiceUnavailableWhenDurableStoreUnavailable(t *testing.T) {
	store := NewRuntimeStore(nil)
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/readings?limit=1", nil)
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected status %d, got %d", http.StatusServiceUnavailable, response.Code)
	}
}

func TestHandleReadingsRangeReturnsServiceUnavailableWhenDurableStoreUnavailable(t *testing.T) {
	store := NewRuntimeStore(nil)
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(
		http.MethodGet,
		"/api/readings?from=1738886400000&to=1738889999000&max_points=2",
		nil,
	)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected status %d, got %d", http.StatusServiceUnavailable, response.Code)
	}
}

func TestHandleAlertsReturnsServiceUnavailableWithoutAnalyzer(t *testing.T) {
	store := &fakeStore{}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/insights", nil)
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected status %d, got %d", http.StatusServiceUnavailable, response.Code)
	}
}

func TestHandleAlertsReturnsAnalyzedAlerts(t *testing.T) {
	store := &fakeStore{}
	engine := &fakeInsightsEngine{
		ready: true,
		snapshot: InsightsSnapshot{
			Source:          "openai",
			GeneratedAt:     1738886460123,
			AnalyzedSamples: 100,
			AnalysisLimit:   900,
			Trigger:         "interval",
			Insights: []Alert{
				{
					Kind:     "alert",
					Severity: "warn",
					Title:    "PM2.5 rising",
					Message:  "PM2.5 is elevated compared with baseline.",
				},
				{
					Kind:     "insight",
					Severity: "info",
					Title:    "Humidity climbing",
					Message:  "Humidity is trending up over the last hour.",
				},
			},
		},
	}
	api := NewAPI(store, "secret")
	api.insightsEngine = engine
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/insights?limit=1", nil)
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}

	var payload struct {
		Insights        []Alert `json:"insights"`
		Source          string  `json:"source"`
		LatestReadingAt *int64  `json:"latest_reading_at"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatalf("decode payload: %v", err)
	}

	if payload.Source != "openai" {
		t.Fatalf("expected source openai, got %q", payload.Source)
	}
	if payload.LatestReadingAt != nil {
		t.Fatalf("expected unknown reading time for an older snapshot, got %d", *payload.LatestReadingAt)
	}
	if len(payload.Insights) != 1 {
		t.Fatalf("expected exactly one insight, got %d", len(payload.Insights))
	}
	if payload.Insights[0].Severity != "warn" {
		t.Fatalf("expected warn severity, got %q", payload.Insights[0].Severity)
	}
	if payload.Insights[0].Kind != "alert" {
		t.Fatalf("expected alert kind, got %q", payload.Insights[0].Kind)
	}
}

func TestInsightsOutdoorRefreshReportsLatestIndoorReadingTime(t *testing.T) {
	const latestReadingAt = 1738886400
	store := &fakeStore{latest: []SensorReading{
		{Timestamp: (latestReadingAt - 60) * 1000},
		{Timestamp: latestReadingAt*1000 + 123},
	}}
	scheduler := NewInsightsScheduler(store, &fakeAlertAnalyzer{}, DefaultInsightsSchedulerConfig())
	scheduler.recompute("startup")
	scheduler.recompute("outdoor")
	api := NewAPI(store, "secret")
	api.insightsEngine = scheduler

	response := httptest.NewRecorder()
	api.Handler().ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/insights", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", response.Code)
	}
	var payload struct {
		GeneratedAt     int64  `json:"generated_at"`
		LatestReadingAt int64  `json:"latest_reading_at"`
		Trigger         string `json:"trigger"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatal(err)
	}
	if payload.Trigger != "outdoor" || payload.LatestReadingAt != latestReadingAt ||
		payload.GeneratedAt <= time.Unix(latestReadingAt, 0).UnixMilli() {
		t.Fatalf("expected fresh outdoor analysis based on the old indoor reading, got %+v", payload)
	}
}

func TestHandleInsightsRejectsPrivateLocationData(t *testing.T) {
	privatePostcode := strings.Join([]string{"A", "A", "1", " ", "1", "A", "A"}, "")
	engine := &fakeInsightsEngine{
		ready: true,
		snapshot: InsightsSnapshot{Insights: []Alert{{
			Kind:     "insight",
			Severity: "info",
			Title:    "Local conditions",
			Message:  "Outdoor context near " + privatePostcode + ".",
		}}},
	}
	api := NewAPI(&fakeStore{}, "secret")
	api.insightsEngine = engine
	request := httptest.NewRequest(http.MethodGet, "/api/insights", nil)
	response := httptest.NewRecorder()

	api.Handler().ServeHTTP(response, request)

	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected status %d, got %d", http.StatusServiceUnavailable, response.Code)
	}
	if strings.Contains(response.Body.String(), privatePostcode) {
		t.Fatal("public insights response exposed private location data")
	}
}

func TestHandleInsightsDefaultsToThreeItems(t *testing.T) {
	store := &fakeStore{}
	engine := &fakeInsightsEngine{
		ready: true,
		snapshot: InsightsSnapshot{
			Source: "openai",
			Insights: []Alert{
				{Kind: "alert", Severity: "critical", Title: "A", Message: "A message"},
				{Kind: "alert", Severity: "warn", Title: "B", Message: "B message"},
				{Kind: "insight", Severity: "info", Title: "C", Message: "C message"},
				{Kind: "tip", Severity: "info", Title: "D", Message: "D message"},
			},
		},
	}
	api := NewAPI(store, "secret")
	api.insightsEngine = engine
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/insights", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}

	var payload struct {
		Insights []Alert `json:"insights"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatalf("decode payload: %v", err)
	}

	if len(payload.Insights) != 3 {
		t.Fatalf("expected default insights limit of 3, got %d", len(payload.Insights))
	}
}

func TestHandleInsightsRejectsLimitAboveThree(t *testing.T) {
	store := &fakeStore{}
	engine := &fakeInsightsEngine{
		ready: true,
		snapshot: InsightsSnapshot{
			Source: "openai",
			Insights: []Alert{
				{Kind: "tip", Severity: "info", Title: "A", Message: "A message"},
			},
		},
	}
	api := NewAPI(store, "secret")
	api.insightsEngine = engine
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/insights?limit=4", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected status %d, got %d", http.StatusBadRequest, response.Code)
	}
}

func TestHandleAlertsReturnsServiceUnavailableWhenSnapshotNotReady(t *testing.T) {
	store := &fakeStore{}
	engine := &fakeInsightsEngine{ready: false}
	api := NewAPI(store, "secret")
	api.insightsEngine = engine
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/insights", nil)
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected status %d, got %d", http.StatusServiceUnavailable, response.Code)
	}
}

func TestHandleInsightsAllowsDefaultReadRateBurst(t *testing.T) {
	store := &fakeStore{}
	engine := &fakeInsightsEngine{
		ready: true,
		snapshot: InsightsSnapshot{
			Source: "openai",
			Insights: []Alert{
				{Kind: "tip", Severity: "info", Title: "Ventilation tip", Message: "Open windows for 10 minutes."},
			},
		},
	}
	api := NewAPI(store, "secret")
	api.insightsEngine = engine
	handler := api.Handler()

	for index := 0; index < 30; index++ {
		request := httptest.NewRequest(http.MethodGet, "/api/insights", nil)
		request.RemoteAddr = "203.0.113.2:5050"
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusOK {
			t.Fatalf("expected status %d for request %d, got %d", http.StatusOK, index+1, response.Code)
		}
	}

	request := httptest.NewRequest(http.MethodGet, "/api/insights", nil)
	request.RemoteAddr = "203.0.113.2:5050"
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}
}

func TestRangeBucketSeconds(t *testing.T) {
	tests := []struct {
		name          string
		fromTimestamp int64
		toTimestamp   int64
		maxPoints     int
		want          int64
	}{
		{
			name:          "one second bucket when range fits",
			fromTimestamp: 100,
			toTimestamp:   199,
			maxPoints:     100,
			want:          1,
		},
		{
			name:          "ceil range into max points",
			fromTimestamp: 100,
			toTimestamp:   199,
			maxPoints:     30,
			want:          4,
		},
		{
			name:          "invalid range falls back",
			fromTimestamp: 100,
			toTimestamp:   100,
			maxPoints:     30,
			want:          1,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got := rangeBucketSeconds(test.fromTimestamp, test.toTimestamp, test.maxPoints)
			if got != test.want {
				t.Fatalf("expected %d, got %d", test.want, got)
			}
		})
	}
}

func TestHandleOpsEventsReturnsPersistedEvents(t *testing.T) {
	store := &fakeOpsStore{
		fakeStore: &fakeStore{},
		events: []OpsEvent{
			{
				ID:        1,
				Timestamp: 1738886400000,
				Kind:      "device_connected",
				Title:     "Device connected",
				Detail:    "Telemetry ingest resumed.",
			},
			{
				ID:        2,
				Timestamp: 1738886460000,
				Kind:      "device_disconnected",
				Title:     "Device disconnected",
				Detail:    "No telemetry received for 45s.",
			},
		},
	}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/ops/events?limit=1", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}

	var payload struct {
		Events []OpsEvent `json:"events"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatalf("decode payload: %v", err)
	}

	if len(payload.Events) != 1 {
		t.Fatalf("expected one event, got %d", len(payload.Events))
	}
	if payload.Events[0].Kind != "device_disconnected" {
		t.Fatalf("expected most recent device_disconnected event, got %q", payload.Events[0].Kind)
	}
}

func TestHandleOpsEventsCanReturnLiveBuffer(t *testing.T) {
	store := &fakeOpsStore{
		fakeStore: &fakeStore{},
		events: []OpsEvent{
			{
				ID:        1,
				Timestamp: 1738886400000,
				Kind:      "persisted_only",
				Title:     "Persisted only",
				Detail:    "Stored event.",
			},
		},
	}
	api := NewAPI(store, "secret")
	api.ops.add(OpsEvent{
		ID:        99,
		Timestamp: 1738886460000,
		Kind:      "live_only",
		Title:     "Live only",
		Detail:    "Buffered event.",
	})
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/ops/events?source=live&limit=1", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}

	var payload struct {
		Events []OpsEvent `json:"events"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	if len(payload.Events) != 1 {
		t.Fatalf("expected one event, got %d", len(payload.Events))
	}
	if payload.Events[0].Kind != "live_only" {
		t.Fatalf("expected live buffer event, got %q", payload.Events[0].Kind)
	}
}

func TestHandleOpsEventsRejectsInvalidLimit(t *testing.T) {
	store := &fakeOpsStore{fakeStore: &fakeStore{}}
	api := NewAPI(store, "secret")
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/ops/events?limit=999", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected status %d, got %d", http.StatusBadRequest, response.Code)
	}
}

func TestHandleOpsEventsReturnsBufferedEventsWhenDurableStoreUnavailable(t *testing.T) {
	store := NewRuntimeStore(nil)
	api := NewAPI(store, "secret")
	api.persistOpsEvent(
		"device_connected",
		"Device connected",
		"Telemetry ingest resumed.",
		1738886400000,
	)
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodGet, "/api/ops/events?limit=2", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}

	var payload struct {
		Events []OpsEvent `json:"events"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatalf("decode payload: %v", err)
	}

	if len(payload.Events) != 1 {
		t.Fatalf("expected one buffered event, got %d", len(payload.Events))
	}
	if payload.Events[0].Kind != "device_connected" {
		t.Fatalf("expected most recent buffered event to be device_connected, got %q", payload.Events[0].Kind)
	}
}

func TestDeviceConnectivityEventsArePersisted(t *testing.T) {
	store := &fakeOpsStore{fakeStore: &fakeStore{}}
	api := NewAPI(
		store,
		"secret",
		WithOpsConfig(OpsConfig{
			DeviceOfflineTimeout: 20 * time.Millisecond,
			MonitorInterval:      5 * time.Millisecond,
		}),
	)
	handler := api.Handler()

	request := httptest.NewRequest(http.MethodPost, "/api/ingest", bytes.NewBufferString(`{
		"timestamp":"1738886400",
		"temperature":"22.4",
		"pressure":"101305",
		"humidity":"40.1",
		"oxidised":"1.2",
		"reduced":"1.1",
		"nh3":"0.7",
		"pm1":"2",
		"pm2":"3",
		"pm10":"4"
	}`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-API-Key", "secret")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)

	if response.Code != http.StatusAccepted {
		t.Fatalf("expected status %d, got %d", http.StatusAccepted, response.Code)
	}

	waitForEvent := func(kind string) {
		t.Helper()

		deadline := time.Now().Add(400 * time.Millisecond)
		for time.Now().Before(deadline) {
			if store.hasEventKind(kind) {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatalf("expected event kind %q to be persisted", kind)
	}

	waitForEvent("device_connected")
	waitForEvent("device_disconnected")
}
