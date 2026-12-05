package server

import (
	"errors"
	"sync"
)

var (
	errStreamCapacity    = errors.New("live stream capacity reached")
	errClientStreamLimit = errors.New("too many live streams for this client")
)

type streamSubscriber struct {
	deviceID string
	clientIP string
}

type streamHub struct {
	mu                  sync.RWMutex
	subscribers         map[chan SensorReading]streamSubscriber
	maxStreams          int
	maxStreamsPerClient int
}

func newStreamHub(maxStreams, maxStreamsPerClient int) *streamHub {
	return &streamHub{
		subscribers:         make(map[chan SensorReading]streamSubscriber),
		maxStreams:          maxStreams,
		maxStreamsPerClient: maxStreamsPerClient,
	}
}

func (hub *streamHub) trySubscribe(deviceID, clientIP string) (<-chan SensorReading, func(), error) {
	hub.mu.Lock()
	defer hub.mu.Unlock()

	if len(hub.subscribers) >= hub.maxStreams {
		return nil, nil, errStreamCapacity
	}
	clientStreams := 0
	for _, subscriber := range hub.subscribers {
		if subscriber.clientIP == clientIP {
			clientStreams++
		}
	}
	if clientStreams >= hub.maxStreamsPerClient {
		return nil, nil, errClientStreamLimit
	}

	channel := make(chan SensorReading, 64)
	hub.subscribers[channel] = streamSubscriber{deviceID: deviceID, clientIP: clientIP}

	unsubscribe := func() {
		hub.mu.Lock()
		if _, exists := hub.subscribers[channel]; exists {
			delete(hub.subscribers, channel)
			close(channel)
		}
		hub.mu.Unlock()
	}

	return channel, unsubscribe, nil
}

func (hub *streamHub) publish(reading SensorReading) {
	hub.mu.RLock()
	defer hub.mu.RUnlock()

	for channel, subscriber := range hub.subscribers {
		if subscriber.deviceID != "" && subscriber.deviceID != reading.DeviceID {
			continue
		}
		select {
		case channel <- reading:
		default:
		}
	}
}

func (hub *streamHub) subscriberCount(deviceID string) int {
	hub.mu.RLock()
	defer hub.mu.RUnlock()

	if deviceID == "" {
		return len(hub.subscribers)
	}

	count := 0
	for _, subscriber := range hub.subscribers {
		if subscriber.deviceID == "" || subscriber.deviceID == deviceID {
			count++
		}
	}
	return count
}
