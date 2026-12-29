import React, { useState } from 'react';
import { FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { MovieEpisode } from '@/types/source-adapter';

type Entry = { episode: MovieEpisode; label: string; index: number };
export function EpisodeGrid({ entries, current, onSelect }: {
  entries: Entry[];
  current: number;
  onSelect: (index: number) => void;
}) {
  const [columns, setColumns] = useState(4);
  const selected = Math.max(0, entries.findIndex(entry => entry.index === current));
  return (
    <View style={styles.grid} onLayout={event => setColumns(Math.max(2, Math.floor(event.nativeEvent.layout.width / 76)))}>
      <FlatList key={columns} numColumns={columns}
        data={entries} extraData={current} keyExtractor={entry => String(entry.index)}
        initialScrollIndex={Math.max(0, Math.floor(selected / columns) - 1)}
        getItemLayout={(_, row) => ({ length: 54, offset: row * 54, index: row })}
        renderItem={({ item }) => {
          const active = item.index === current;
          return <TouchableOpacity style={[styles.cell, { width: `${100 / columns}%` }]}
            accessibilityLabel={item.episode.name} accessibilityRole="button" accessibilityState={{ selected: active }}
            onPress={() => onSelect(item.index)}>
            <View style={[styles.content, active && styles.active]}>
              <Text style={[styles.text, active && styles.selected]} numberOfLines={2}>{item.label}</Text>
            </View>
          </TouchableOpacity>;
        }} />
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flex: 1, minHeight: 54 },
  cell: { height: 54, padding: 4 },
  content: { flex: 1, borderRadius: 10, backgroundColor: '#303238', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2 },
  text: { fontSize: 14, color: '#F7F8FB', textAlign: 'center' },
  active: { backgroundColor: '#F5F8FC' },
  selected: { color: '#14161A', fontWeight: '700' },
});
